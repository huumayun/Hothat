import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  SkipForward,
  Square,
  Flag,
  Ban,
  Send,
  Eye,
  EyeOff,
  ShieldAlert,
  ShieldCheck,
  Users,
  RefreshCw,
  LogOut,
  Lock,
  Play,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { ReportModal } from '../components/ReportModal';
import { PrivacyModal } from '../components/PrivacyModal';
import { useSignaling } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import { inspectVideoFrameForNsfw } from '../lib/nsfw';
import type {
  ReportReason,
  ServerSignal,
  SessionInitResponse,
} from '../lib/protocol';

interface ChatProps {
  session: SessionInitResponse;
  interests: string[];
  hideIpRelayOnly: boolean;
  onExitToGate: () => void;
}

type MatchStatus = 'searching' | 'matched' | 'stopped';

interface StreamVideoProps {
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
  className?: string;
  testId?: string;
  videoRefCallback?: (el: HTMLVideoElement | null) => void;
}

function StreamVideo({
  stream,
  muted = false,
  mirrored = false,
  className = '',
  testId,
  videoRefCallback,
}: StreamVideoProps) {
  const internalRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = internalRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (stream) {
      void el.play().catch(() => {
        // Autoplay policy handled on user gesture
      });
    }
  }, [stream]);

  return (
    <video
      ref={(node) => {
        internalRef.current = node;
        videoRefCallback?.(node);
      }}
      data-testid={testId}
      autoPlay
      playsInline
      muted={muted}
      className={`${mirrored ? 'mirror-video' : ''} ${className}`}
    />
  );
}

export function Chat({
  session,
  interests,
  hideIpRelayOnly,
  onExitToGate,
}: ChatProps) {
  const [status, setStatus] = useState<MatchStatus>('searching');
  const [partnerBlurred, setPartnerBlurred] = useState<boolean>(true);
  const [nsfwAlert, setNsfwAlert] = useState<boolean>(false);
  const [commonInterests, setCommonInterests] = useState<string[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [reportOpen, setReportOpen] = useState<boolean>(false);
  const [privacyOpen, setPrivacyOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [canReportRecent, setCanReportRecent] = useState<boolean>(false);

  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
  const nsfwCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const lastNextAtRef = useRef<number>(0);
  const statusRef = useRef<MatchStatus>(status);
  statusRef.current = status;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const sendSignalBridgeRef = useRef<
    (msg: Parameters<ReturnType<typeof useSignaling>['sendSignal']>[0]) => boolean
  >(() => false);

  const webrtc = useWebRTC({
    sessionToken: session.sessionToken,
    demoMode: session.demoMode,
    hideIpRelayOnly,
    sendSignal: (msg) => sendSignalBridgeRef.current(msg),
  });

  const handleServerSignal = useCallback(
    (sig: ServerSignal) => {
      switch (sig.type) {
        case 'queued': {
          setStatus('searching');
          setCommonInterests([]);
          setPartnerBlurred(true);
          setNsfwAlert(false);
          break;
        }
        case 'matched': {
          setStatus('matched');
          setPartnerBlurred(true);
          setNsfwAlert(false);
          setCanReportRecent(true);
          setCommonInterests(sig.commonInterests || []);

          if (sig.initiator) {
            void webrtc.startAsInitiator();
          } else {
            void webrtc.prepareAsResponder();
          }

          const tagNote =
            sig.commonInterests && sig.commonInterests.length > 0
              ? ` · ${sig.commonInterests.map((t) => `#${t}`).join(' ')}`
              : '';
          webrtc.addSystemMessage(`নতুন একজনের সাথে যুক্ত হয়েছেন${tagNote}`);
          break;
        }
        case 'offer': {
          void webrtc.handleRemoteOffer(sig.sdp);
          break;
        }
        case 'answer': {
          void webrtc.handleRemoteAnswer(sig.sdp);
          break;
        }
        case 'ice': {
          void webrtc.handleRemoteIce(sig.candidate);
          break;
        }
        case 'partner-left': {
          webrtc.closePeerConnection(true);
          setPartnerBlurred(true);
          setNsfwAlert(false);
          setCommonInterests([]);

          if (statusRef.current !== 'stopped') {
            setStatus('searching');
            showToast('পাশের জন চলে গেছেন — নতুন কাউকে খোঁজা হচ্ছে');
            sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
          }
          break;
        }
        case 'stopped': {
          webrtc.closePeerConnection(true);
          setStatus('stopped');
          setPartnerBlurred(true);
          setNsfwAlert(false);
          break;
        }
        case 'blocked-ack': {
          showToast('ব্যবহারকারীকে ব্লক করা হয়েছে');
          setStatus('searching');
          sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
          break;
        }
        case 'report-ack': {
          setCanReportRecent(false);
          showToast(
            sig.bannedTarget
              ? 'রিপোর্ট গৃহীত — ব্যবহারকারীকে অটো-ব্যান করা হয়েছে'
              : 'রিপোর্ট ও ব্লক সম্পন্ন হয়েছে',
          );
          if (statusRef.current !== 'stopped') {
            setStatus('searching');
            sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
          }
          break;
        }
        case 'error': {
          if (sig.code === 'next_cooldown') {
            showToast('একটু ধীরে Next চাপুন');
          }
          break;
        }
      }
    },
    [interests, session.clientId, showToast, webrtc],
  );

  const signaling = useSignaling({
    sessionToken: session.sessionToken,
    demoMode: session.demoMode,
    clientId: session.clientId,
    onSignal: handleServerSignal,
  });

  sendSignalBridgeRef.current = signaling.sendSignal;

  const initialJoinSentRef = useRef(false);
  useEffect(() => {
    if (signaling.connState === 'connected' && !initialJoinSentRef.current) {
      initialJoinSentRef.current = true;
      signaling.sendSignal({ type: 'join', id: session.clientId, interests });
    }
    if (signaling.connState === 'disconnected') {
      initialJoinSentRef.current = false;
    }
  }, [signaling.connState, signaling.sendSignal, session.clientId, interests]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [webrtc.messages, webrtc.partnerTyping]);

  useEffect(() => {
    if (status !== 'matched' || !webrtc.remoteStream) return;
    if (!nsfwCanvasRef.current) {
      nsfwCanvasRef.current = document.createElement('canvas');
    }

    const timer = window.setInterval(async () => {
      if (!nsfwCanvasRef.current) return;
      const res = await inspectVideoFrameForNsfw(
        remoteVideoElRef.current,
        nsfwCanvasRef.current,
      );
      if (res?.flagged) {
        setPartnerBlurred(true);
        setNsfwAlert(true);
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, [status, webrtc.remoteStream]);

  const handleNext = useCallback(() => {
    const now = Date.now();
    if (now - lastNextAtRef.current < 650) return;
    lastNextAtRef.current = now;

    webrtc.closePeerConnection(true);
    setPartnerBlurred(true);
    setNsfwAlert(false);
    setCommonInterests([]);
    setStatus('searching');
    signaling.sendSignal({ type: 'next', interests });
  }, [interests, signaling, webrtc]);

  const handleStop = useCallback(() => {
    webrtc.closePeerConnection(true);
    setPartnerBlurred(true);
    setNsfwAlert(false);
    setCommonInterests([]);
    setStatus('stopped');
    signaling.sendSignal({ type: 'stop' });
  }, [signaling, webrtc]);

  const handleBlock = useCallback(() => {
    webrtc.closePeerConnection(true);
    setPartnerBlurred(true);
    setNsfwAlert(false);
    setCommonInterests([]);
    signaling.sendSignal({ type: 'block' });
  }, [signaling, webrtc]);

  const handleReportSubmit = useCallback(
    (reason: ReportReason) => {
      setReportOpen(false);
      webrtc.closePeerConnection(true);
      setPartnerBlurred(true);
      setNsfwAlert(false);
      setCommonInterests([]);
      signaling.sendSignal({ type: 'report', reason });
    },
    [signaling, webrtc],
  );

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !reportOpen && !privacyOpen) {
        ev.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, privacyOpen, reportOpen]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const sent = webrtc.sendChatMessage(chatInput);
    if (sent) {
      setChatInput('');
      webrtc.sendTypingState(false);
    }
  };

  if (signaling.connState === 'banned' || signaling.banNotice) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#070d0c] p-4">
        <div
          data-testid="banned-screen"
          className="animate-fade-in-up w-full max-w-sm rounded-3xl border border-rose-500/35 bg-[#101517] p-7 text-center shadow-2xl"
        >
          <ShieldAlert className="mx-auto h-11 w-11 text-rose-400" />
          <h2 className="mt-3 text-lg font-bold text-white">Temporarily Banned</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            একাধিক রিপোর্টের কারণে আপনার সংযোগ সাময়িকভাবে বন্ধ আছে।
          </p>
          {signaling.banNotice?.expiresAt && (
            <p className="mt-2 text-[11px] font-medium text-rose-300">
              Until: {new Date(signaling.banNotice.expiresAt).toLocaleString()}
            </p>
          )}
          <button
            type="button"
            onClick={onExitToGate}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            <LogOut className="h-3.5 w-3.5" />
            Back Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] flex-col bg-[#070d0c] text-slate-100">
      {/* Ultra-Clean Top Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#0a1210] px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2.5">
          <Logo size={28} />
          <span className="text-sm font-extrabold tracking-tight text-white">Hothat</span>
          {session.demoMode && (
            <span className="rounded-md border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              Preview
            </span>
          )}
          {webrtc.relayActive && (
            <span className="hidden items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline-flex">
              <Lock className="h-2.5 w-2.5" />
              Relay
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div
            data-testid="online-count-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-300"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <Users className="h-3 w-3" />
            <span>{signaling.onlineCount}</span>
          </div>

          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            aria-label="Rules and privacy"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white sm:px-2.5 sm:py-1 sm:text-xs"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Rules</span>
          </button>

          <button
            type="button"
            onClick={() => {
              handleStop();
              onExitToGate();
            }}
            aria-label="Exit"
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white sm:px-2.5 sm:py-1 sm:text-xs"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Exit</span>
          </button>
        </div>
      </header>

      {/* Camera Permission Error Banner */}
      {webrtc.mediaError && (
        <div
          role="alert"
          data-testid="camera-error-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-950/55 px-4 py-2 text-xs text-rose-100"
        >
          <span>{webrtc.mediaError}</span>
          <button
            type="button"
            onClick={() => void webrtc.retryMedia()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-rose-400 active:scale-95"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="animate-fade-in-up pointer-events-none fixed left-1/2 top-14 z-40 -translate-x-1/2 rounded-full border border-white/15 bg-[#101c19]/95 px-4 py-1.5 text-xs font-medium text-emerald-200 shadow-xl backdrop-blur">
          {toast}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2 lg:grid lg:grid-cols-[1.2fr_0.8fr] lg:gap-3 lg:p-3">
        {/* Video Column */}
        <div className="flex min-h-0 flex-[1.25] flex-col gap-2 lg:grid lg:grid-rows-2 lg:gap-3">
          {/* Stranger Video */}
          <div
            data-testid="stranger-video-stage"
            className="relative flex min-h-[220px] flex-1 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1211]"
          >
            {status === 'matched' && webrtc.remoteStream ? (
              <>
                <StreamVideo
                  stream={webrtc.remoteStream}
                  testId="remote-video"
                  videoRefCallback={(el) => {
                    remoteVideoElRef.current = el;
                  }}
                  className={`h-full w-full object-cover transition-all duration-300 ${
                    partnerBlurred ? 'scale-110 blur-2xl' : 'scale-100 blur-0'
                  }`}
                />

                {partnerBlurred && (
                  <div
                    data-testid="blur-shield-overlay"
                    className="absolute inset-0 flex flex-col items-center justify-center bg-black/40 p-4 text-center backdrop-blur-md transition-opacity"
                  >
                    {nsfwAlert && (
                      <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-950/85 px-3 py-1 text-[11px] font-semibold text-rose-200">
                        <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                        AI Safety Blur
                      </div>
                    )}
                    <button
                      type="button"
                      data-testid="unblur-video-btn"
                      onClick={() => setPartnerBlurred(false)}
                      className="inline-flex items-center gap-2 rounded-2xl border border-white/20 bg-black/75 px-4 py-2.5 text-xs font-bold text-white shadow-xl transition hover:border-emerald-400 hover:bg-black/90 active:scale-95"
                    >
                      <Eye className="h-4 w-4 text-emerald-400" />
                      Tap to Reveal
                    </button>
                  </div>
                )}

                {/* Minimal top-left tag */}
                <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-lg bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
                    Stranger
                  </span>
                  {commonInterests.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg border border-emerald-400/35 bg-emerald-950/75 px-2 py-0.5 text-[11px] font-semibold text-emerald-300"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>

                {!partnerBlurred && (
                  <button
                    type="button"
                    onClick={() => setPartnerBlurred(true)}
                    className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-xl bg-black/60 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 backdrop-blur transition hover:bg-black/85 active:scale-95"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    Blur
                  </button>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center justify-center px-6 text-center">
                {status === 'searching' ? (
                  <>
                    <div className="h-9 w-9 animate-spin rounded-full border-2 border-emerald-500/20 border-t-emerald-400" />
                    <p
                      data-testid="searching-indicator"
                      className="mt-3 text-sm font-semibold text-white"
                    >
                      Searching...
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {interests.length > 0
                        ? `${interests.map((t) => `#${t}`).join(' ')} — না মিললে যে কারো সাথে যুক্ত হবে`
                        : 'নতুন কাউকে খোঁজা হচ্ছে...'}
                    </p>
                  </>
                ) : status === 'matched' ? (
                  <>
                    <div className="h-8 w-8 animate-pulse rounded-full bg-emerald-500/25" />
                    <p className="mt-2.5 text-xs text-slate-300">Connecting video...</p>
                  </>
                ) : (
                  <>
                    <p
                      data-testid="stopped-indicator"
                      className="text-sm font-semibold text-slate-300"
                    >
                      Stopped
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      আবার শুরু করতে Start চাপুন
                    </p>
                  </>
                )}
              </div>
            )}

            {/* Mobile Floating PiP [You] */}
            <div className="absolute bottom-2.5 right-2.5 z-20 h-28 w-20 overflow-hidden rounded-xl border border-white/20 bg-black shadow-2xl sm:h-32 sm:w-24 lg:hidden">
              {webrtc.localStream && webrtc.camEnabled ? (
                <StreamVideo
                  stream={webrtc.localStream}
                  muted
                  mirrored
                  testId="local-video-mobile"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-slate-900 text-[10px] text-slate-400">
                  <VideoOff className="h-4 w-4" />
                </div>
              )}
              <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                You
              </span>
            </div>

            {/* Mobile Mic & Cam Toggles */}
            <div className="absolute bottom-2.5 left-2.5 z-20 flex gap-1.5 lg:hidden">
              <button
                type="button"
                onClick={webrtc.toggleMic}
                aria-label="Toggle microphone"
                className={`rounded-xl p-2 backdrop-blur transition active:scale-95 ${
                  webrtc.micEnabled ? 'bg-black/65 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {webrtc.micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={webrtc.toggleCam}
                aria-label="Toggle camera"
                className={`rounded-xl p-2 backdrop-blur transition active:scale-95 ${
                  webrtc.camEnabled ? 'bg-black/65 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {webrtc.camEnabled ? (
                  <VideoIcon className="h-4 w-4" />
                ) : (
                  <VideoOff className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Desktop Local Video Box */}
          <div className="relative hidden overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1211] lg:flex lg:items-center lg:justify-center">
            {webrtc.localStream && webrtc.camEnabled ? (
              <StreamVideo
                stream={webrtc.localStream}
                muted
                mirrored
                testId="local-video-desktop"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center text-slate-500">
                <VideoOff className="h-7 w-7" />
                <span className="mt-1.5 text-xs">Camera Off</span>
              </div>
            )}

            <div className="absolute left-3 top-3 rounded-lg bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
              You
            </div>

            <div className="absolute bottom-3 right-3 flex items-center gap-2">
              <button
                type="button"
                data-testid="toggle-mic-btn"
                onClick={webrtc.toggleMic}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold backdrop-blur transition active:scale-95 ${
                  webrtc.micEnabled
                    ? 'bg-black/65 text-white hover:bg-black/85'
                    : 'bg-rose-600 text-white hover:bg-rose-500'
                }`}
              >
                {webrtc.micEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                {webrtc.micEnabled ? 'Mic' : 'Muted'}
              </button>
              <button
                type="button"
                data-testid="toggle-cam-btn"
                onClick={webrtc.toggleCam}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold backdrop-blur transition active:scale-95 ${
                  webrtc.camEnabled
                    ? 'bg-black/65 text-white hover:bg-black/85'
                    : 'bg-rose-600 text-white hover:bg-rose-500'
                }`}
              >
                {webrtc.camEnabled ? (
                  <VideoIcon className="h-3.5 w-3.5" />
                ) : (
                  <VideoOff className="h-3.5 w-3.5" />
                )}
                {webrtc.camEnabled ? 'Cam' : 'Off'}
              </button>
            </div>
          </div>
        </div>

        {/* Clean Chat Panel */}
        <section className="flex min-h-[160px] flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0b1211]">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2">
            <span className="text-xs font-semibold text-slate-200">Chat</span>
            <span className="text-[10px] text-slate-500">P2P · Not Saved</span>
          </div>

          <div
            data-testid="chat-messages"
            className="clean-scroll flex-1 space-y-2 overflow-y-auto p-3 text-xs sm:text-sm"
          >
            {webrtc.messages.length === 0 && (
              <p className="py-8 text-center text-xs text-slate-500">
                {status === 'matched' ? 'হাই বলে কথা শুরু করুন!' : 'যুক্ত হলে এখানে চ্যাট করতে পারবেন'}
              </p>
            )}

            {webrtc.messages.map((m) =>
              m.sender === 'system' ? (
                <div key={m.id} className="py-1 text-center text-[11px] font-medium text-emerald-300/80">
                  {m.text}
                </div>
              ) : (
                <div
                  key={m.id}
                  className={`animate-fade-in-up flex ${m.sender === 'me' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] break-words rounded-2xl px-3.5 py-2 ${
                      m.sender === 'me'
                        ? 'bg-emerald-500 font-medium text-slate-950'
                        : 'border border-white/10 bg-white/[0.06] text-slate-100'
                    }`}
                  >
                    {m.text}
                  </div>
                </div>
              ),
            )}

            {webrtc.partnerTyping && (
              <div className="text-[11px] italic text-slate-400">Typing...</div>
            )}
            <div ref={chatBottomRef} />
          </div>

          <form
            onSubmit={handleSendChat}
            className="flex items-center gap-2 border-t border-white/[0.06] bg-black/20 p-2"
          >
            <input
              type="text"
              data-testid="chat-input"
              disabled={status !== 'matched'}
              value={chatInput}
              maxLength={500}
              onChange={(e) => {
                setChatInput(e.target.value);
                webrtc.sendTypingState(e.target.value.length > 0);
              }}
              placeholder={status === 'matched' ? 'Type a message...' : 'Waiting for match...'}
              className="flex-1 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none disabled:opacity-45 sm:text-sm"
            />
            <button
              type="submit"
              data-testid="chat-send-btn"
              disabled={status !== 'matched' || !chatInput.trim()}
              aria-label="Send message"
              className="inline-flex items-center justify-center rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 active:scale-95 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </section>
      </div>

      {/* Crisp English Action Bar with Icons */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.07] bg-[#0a1210] px-3 py-2.5 sm:px-4">
        <div className="flex flex-1 items-center gap-2 sm:flex-initial">
          <button
            type="button"
            data-testid="stop-btn"
            disabled={status === 'stopped'}
            onClick={handleStop}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-3.5 py-2.5 text-xs font-bold text-slate-200 transition hover:bg-white/10 active:scale-95 disabled:opacity-35 sm:px-5"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            Stop
          </button>

          <button
            type="button"
            data-testid="next-btn"
            onClick={handleNext}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 active:scale-95 sm:flex-initial sm:px-8 sm:text-sm"
          >
            {status === 'stopped' ? (
              <>
                <Play className="h-4 w-4 fill-current" />
                Start
              </>
            ) : (
              <>
                <SkipForward className="h-4 w-4 fill-current" />
                Next
              </>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="block-btn"
            disabled={status !== 'matched' && !canReportRecent}
            onClick={handleBlock}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/20 active:scale-95 disabled:opacity-30"
          >
            <Ban className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Block</span>
          </button>

          <button
            type="button"
            data-testid="report-btn"
            disabled={status !== 'matched' && !canReportRecent}
            onClick={() => setReportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/15 px-3.5 py-2.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25 active:scale-95 disabled:opacity-30 sm:px-4"
          >
            <Flag className="h-3.5 w-3.5" />
            Report
          </button>
        </div>
      </footer>

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onSubmit={handleReportSubmit}
      />
      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}
