import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  RefreshCcw,
  SkipForward,
  Square,
  Flag,
  Ban,
  Send,
  Eye,
  EyeOff,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
  MessageSquare,
  X,
  RefreshCw,
  Play,
  ArrowLeft,
  Home,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { ReportModal } from '../components/ReportModal';
import { PrivacyModal } from '../components/PrivacyModal';
import { useSignaling } from '../hooks/useSignaling';
import { useWebRTC } from '../hooks/useWebRTC';
import { inspectVideoFrameForNsfw } from '../lib/nsfw';
import { playMatchChime, triggerHapticTap } from '../lib/sound';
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
        // Autoplay handled on gesture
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
  const [leftTransition, setLeftTransition] = useState<boolean>(false);
  const leftTimerRef = useRef<number | undefined>(undefined);
  const [autoUnblur, setAutoUnblur] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('hothat_auto_unblur') === 'true';
    } catch {
      return false;
    }
  });
  const [partnerBlurred, setPartnerBlurred] = useState<boolean>(!autoUnblur);
  const autoUnblurRef = useRef<boolean>(autoUnblur);
  autoUnblurRef.current = autoUnblur;
  const [nsfwAlert, setNsfwAlert] = useState<boolean>(false);
  const [commonInterests, setCommonInterests] = useState<string[]>([]);
  const [chatInput, setChatInput] = useState<string>('');
  const [mobileChatOpen, setMobileChatOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [reportOpen, setReportOpen] = useState<boolean>(false);
  const [privacyOpen, setPrivacyOpen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [canReportRecent, setCanReportRecent] = useState<boolean>(false);
  const [swipeOffsetX, setSwipeOffsetX] = useState<number>(0);

  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
  const nsfwCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const desktopChatBottomRef = useRef<HTMLDivElement | null>(null);
  const lastNextAtRef = useRef<number>(0);
  const touchStartXRef = useRef<number | null>(null);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const statusRef = useRef<MatchStatus>(status);
  statusRef.current = status;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3000);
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
          setPartnerBlurred(!autoUnblurRef.current);
          setNsfwAlert(false);
          break;
        }
        case 'matched': {
          setStatus('matched');
          setPartnerBlurred(!autoUnblurRef.current);
          setNsfwAlert(false);
          setCanReportRecent(true);
          setCommonInterests(sig.commonInterests || []);
          playMatchChime(soundEnabledRef.current);

          if (sig.initiator) {
            void webrtc.startAsInitiator();
          } else {
            void webrtc.prepareAsResponder();
          }

          const tagNote =
            sig.commonInterests && sig.commonInterests.length > 0
              ? ` • ${sig.commonInterests.map((t) => `#${t}`).join(' ')}`
              : '';
          webrtc.addSystemMessage(`নতুন ম্যাচ${tagNote}`);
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
          setPartnerBlurred(!autoUnblurRef.current);
          setNsfwAlert(false);
          setCommonInterests([]);
          setMobileChatOpen(false);

          if (statusRef.current !== 'stopped') {
            setStatus('searching');
            setLeftTransition(true);
            if (leftTimerRef.current) window.clearTimeout(leftTimerRef.current);
            leftTimerRef.current = window.setTimeout(() => {
              setLeftTransition(false);
              if (statusRef.current === 'searching') {
                sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
              }
            }, 1300);
          }
          break;
        }
        case 'stopped': {
          webrtc.closePeerConnection(true);
          setStatus('stopped');
          setPartnerBlurred(true);
          setNsfwAlert(false);
          setMobileChatOpen(false);
          break;
        }
        case 'blocked-ack': {
          showToast('ব্লক করা হয়েছে');
          setStatus('searching');
          sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
          break;
        }
        case 'report-ack': {
          setCanReportRecent(false);
          showToast(sig.bannedTarget ? 'রিপোর্ট ও অটো-ব্যান সম্পন্ন' : 'রিপোর্ট ও ব্লক সম্পন্ন');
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

  // Self-healing queue heartbeat: prevents any socket from ever stalling in "Finding new stranger..."
  // when another user is online and available (stays well below 20/min server rate limit).
  useEffect(() => {
    if (
      status !== 'searching' ||
      leftTransition ||
      signaling.connState !== 'connected' ||
      signaling.onlineCount < 2
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (statusRef.current === 'searching') {
        sendSignalBridgeRef.current({ type: 'join', id: session.clientId, interests });
      }
    }, 5500);
    return () => window.clearInterval(timer);
  }, [status, leftTransition, signaling.connState, signaling.onlineCount, session.clientId, interests]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    desktopChatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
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

  useEffect(() => {
    return () => {
      if (leftTimerRef.current) window.clearTimeout(leftTimerRef.current);
    };
  }, []);

  const handleNext = useCallback(() => {
    const now = Date.now();
    if (now - lastNextAtRef.current < 600) return;
    lastNextAtRef.current = now;
    triggerHapticTap();
    if (leftTimerRef.current) window.clearTimeout(leftTimerRef.current);
    setLeftTransition(false);

    webrtc.closePeerConnection(true);
    setPartnerBlurred(!autoUnblurRef.current);
    setNsfwAlert(false);
    setCommonInterests([]);
    setMobileChatOpen(false);
    setStatus('searching');
    signaling.sendSignal({ type: 'next', interests });
  }, [interests, signaling, webrtc]);

  const handleStop = useCallback(() => {
    webrtc.closePeerConnection(true);
    setPartnerBlurred(true);
    setNsfwAlert(false);
    setCommonInterests([]);
    setMobileChatOpen(false);
    setStatus('stopped');
    signaling.sendSignal({ type: 'stop' });
  }, [signaling, webrtc]);

  const handleBlock = useCallback(() => {
    webrtc.closePeerConnection(true);
    setPartnerBlurred(true);
    setNsfwAlert(false);
    setCommonInterests([]);
    setMobileChatOpen(false);
    signaling.sendSignal({ type: 'block' });
  }, [signaling, webrtc]);

  const handleReportSubmit = useCallback(
    (reason: ReportReason) => {
      setReportOpen(false);
      webrtc.closePeerConnection(true);
      setPartnerBlurred(true);
      setNsfwAlert(false);
      setCommonInterests([]);
      setMobileChatOpen(false);
      signaling.sendSignal({ type: 'report', reason });
    },
    [signaling, webrtc],
  );

  // Desktop keyboard shortcuts: Esc = Next, M = Mute, V = Camera
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (reportOpen || privacyOpen) return;
      const target = ev.target as HTMLElement | null;
      const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      if (ev.key === 'Escape') {
        ev.preventDefault();
        handleNext();
        return;
      }
      if (typing) return;

      if (ev.key.toLowerCase() === 'm') {
        ev.preventDefault();
        webrtc.toggleMic();
      } else if (ev.key.toLowerCase() === 'v') {
        ev.preventDefault();
        webrtc.toggleCam();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNext, privacyOpen, reportOpen, webrtc]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const sent = webrtc.sendChatMessage(chatInput);
    if (sent) {
      setChatInput('');
      webrtc.sendTypingState(false);
    }
  };

  // Mobile swipe-left gesture (>65px skips to Next Stranger)
  const onTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const delta = e.touches[0].clientX - touchStartXRef.current;
    if (delta < 0) {
      setSwipeOffsetX(Math.max(-110, delta));
    }
  };
  const onTouchEnd = () => {
    if (swipeOffsetX < -65) {
      handleNext();
    }
    setSwipeOffsetX(0);
    touchStartXRef.current = null;
  };

  const lastChatPreview = [...webrtc.messages]
    .reverse()
    .find((m) => m.sender !== 'system');

  const statusPillLabel =
    signaling.connState === 'disconnected'
      ? 'Reconnecting...'
      : status === 'stopped'
        ? 'Stopped'
        : webrtc.rtcState === 'connected'
          ? 'Connected'
          : 'Connecting...';

  const statusDotColor =
    signaling.connState === 'disconnected'
      ? 'bg-amber-400'
      : status === 'stopped'
        ? 'bg-slate-400'
        : 'bg-[#10B981]';

  // Banned Screen
  if (signaling.connState === 'banned' || signaling.banNotice) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#0B0F0E] p-4">
        <div
          data-testid="banned-screen"
          className="animate-fade-in-up w-full max-w-xs rounded-3xl border border-[#F42A41]/35 bg-[#101615] p-6 text-center shadow-2xl"
        >
          <ShieldAlert className="mx-auto h-10 w-10 text-[#F42A41]" />
          <h2 className="mt-3 text-base font-bold text-white">Temporarily Banned</h2>
          <p className="mt-1.5 text-xs text-slate-400">
            বাকি সময়: {signaling.banNotice?.expiresAt ? new Date(signaling.banNotice.expiresAt).toLocaleString() : '24h'}
          </p>
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            className="mt-4 w-full rounded-2xl bg-white/[0.08] py-2.5 text-xs font-semibold text-white transition hover:bg-white/[0.14]"
          >
            Rules / Privacy
          </button>
          <button
            type="button"
            onClick={onExitToGate}
            className="mt-2 w-full rounded-2xl py-2 text-xs text-slate-400 hover:text-white"
          >
            Back Home
          </button>
        </div>
        <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] flex-col bg-[#0B0F0E] text-slate-100">
      {/* Minimal Shared Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0B0F0E] px-3 py-2 sm:px-5">
        <div className="flex items-center gap-2.5">
          <Logo size={28} />
          <div className="flex items-center gap-2">
            <span className="text-sm font-extrabold tracking-tight text-white">Hothat</span>
            <div
              data-testid="online-count-badge"
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300"
            >
              <span className="animate-live-dot h-1.5 w-1.5 rounded-full bg-[#10B981]" />
              <span>{signaling.onlineCount}</span>
            </div>
            <span className="hidden text-[11px] text-slate-500 sm:inline">হঠাৎ কথা • 18+ BD</span>
          </div>
          {session.demoMode && (
            <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
              Preview
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            aria-label="Rules and privacy"
            className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.1] active:scale-[0.95]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span className="hidden sm:inline">Rules</span>
          </button>
        </div>
      </header>

      {/* Clean Camera/Mic Permission Error Banner (1 line + 1 Retry button) */}
      {webrtc.mediaError && (
        <div
          role="alert"
          data-testid="camera-error-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-[#F42A41]/30 bg-[#F42A41]/15 px-4 py-2 text-xs text-rose-100"
        >
          <span>ক্যামেরা/মাইক চালু করতে অনুমতি দিন</span>
          <button
            type="button"
            onClick={() => void webrtc.retryMedia()}
            className="inline-flex items-center gap-1 rounded-xl bg-[#F42A41] px-3 py-1 text-[11px] font-bold text-white transition hover:bg-rose-500 active:scale-[0.95]"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="animate-fade-in-up pointer-events-none fixed left-1/2 top-14 z-40 -translate-x-1/2 rounded-full border border-white/10 bg-[#121917]/95 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md">
          {toast}
        </div>
      )}

      {/* RADAR SEARCHING STATE */}
      {status === 'searching' ? (
        <main className="flex min-h-0 flex-1 items-center justify-center p-4">
          <div className="animate-fade-in-up flex w-full max-w-sm flex-col items-center rounded-3xl border border-white/[0.08] bg-[#101615] p-6 text-center shadow-2xl">
            {/* Dual Pulsing Radar Rings (#006A4E + #F42A41) */}
            <div className="relative flex h-28 w-28 items-center justify-center">
              <span
                aria-hidden="true"
                className="animate-radar-emerald absolute inset-0 rounded-full border-2 border-[#006A4E]"
              />
              <span
                aria-hidden="true"
                className="animate-radar-red absolute inset-0 rounded-full border-2 border-[#F42A41]"
              />
              <Logo size={48} className="relative z-10 rounded-2xl" />
            </div>

            <h2
              data-testid="searching-indicator"
              className="mt-4 text-base font-bold text-white"
            >
              {leftTransition ? 'Stranger left' : 'Finding new stranger...'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {leftTransition
                ? 'পাশের জন চলে গেছেন — নতুন কাউকে খোঁজা হচ্ছে...'
                : 'কাউকে না পেলে ২.৫ সেকেন্ড পর র‍্যান্ডম ম্যাচ হবে'}
            </p>

            {/* Compact Mirror Camera Preview */}
            <div className="relative mt-5 aspect-video w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-black">
              {webrtc.localStream && webrtc.camEnabled ? (
                <StreamVideo
                  stream={webrtc.localStream}
                  muted
                  mirrored
                  testId="local-video-desktop"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-slate-500">
                  <VideoOff className="h-6 w-6" />
                </div>
              )}
              <span className="animate-live-dot absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full bg-[#10B981]" />
              <span className="sr-only" data-testid="local-video-mobile" />
            </div>

            <button
              type="button"
              onClick={() => {
                handleStop();
                onExitToGate();
              }}
              className="mt-5 w-full rounded-2xl bg-white/[0.07] py-2.5 text-xs font-bold text-slate-200 transition hover:bg-white/[0.13] active:scale-[0.98]"
            >
              Cancel
            </button>
          </div>
        </main>
      ) : (
        /* ACTIVE CALL / STOPPED WORKSPACE — User Sketch:
           Desktop: [ C1 (Stranger) | C2 (You) ]  |  [ Text Chat + Next / Stop ]
           Mobile:  Full-screen Stranger + PiP You + Chat Drawer + Bottom Action Bar */
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2 md:grid md:grid-cols-[1fr_320px] lg:grid-cols-[1fr_360px] md:gap-3 md:p-3">
          {/* LEFT: Equal Side-by-Side Videos C1 (Stranger) | C2 (You) on Desktop, Full-Screen Stranger on Mobile */}
          <div className="flex min-h-0 flex-1 gap-2 md:grid md:grid-cols-2 md:gap-3">
            {/* C1: Stranger Video */}
            <div
              data-testid="stranger-video-stage"
              onTouchStart={onTouchStart}
              onTouchMove={onTouchMove}
              onTouchEnd={onTouchEnd}
              style={
                swipeOffsetX !== 0
                  ? { transform: `translateX(${swipeOffsetX}px)` }
                  : undefined
              }
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0b100f] transition-transform duration-150"
            >
              {status === 'matched' && webrtc.remoteStream ? (
                <>
                  <StreamVideo
                    stream={webrtc.remoteStream}
                    testId="remote-video"
                    videoRefCallback={(el) => {
                      remoteVideoElRef.current = el;
                    }}
                    className={`blur-reveal-transition h-full w-full object-cover ${
                      partnerBlurred ? 'scale-[1.08] blur-[24px]' : 'scale-100 blur-0'
                    }`}
                  />

                  {/* Stranger Camera Off Overlay */}
                  {!partnerBlurred && !webrtc.partnerCamOn && (
                    <div
                      data-testid="stranger-cam-off-overlay"
                      className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0b100f]/95 p-4 text-center"
                    >
                      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/[0.07] text-slate-300">
                        <VideoOff className="h-6 w-6" />
                      </span>
                      <p className="mt-3 text-sm font-bold text-white">
                        {!webrtc.partnerMicOn ? 'Camera & Mic Off' : 'Camera Off'}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        {!webrtc.partnerMicOn
                          ? 'পাশের জনের ক্যামেরা ও মাইক বন্ধ আছে'
                          : 'পাশের জনের ক্যামেরা বন্ধ আছে'}
                      </p>
                    </div>
                  )}

                  {/* Safety Blur Overlay */}
                  {partnerBlurred && (
                    <div
                      data-testid="blur-shield-overlay"
                      className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/35 p-4 text-center backdrop-blur-md"
                    >
                      {nsfwAlert && (
                        <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-[#F42A41]/90 px-3 py-1 text-[11px] font-bold text-white">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          AI Safety Blur
                        </div>
                      )}
                      <button
                        type="button"
                        data-testid="unblur-video-btn"
                        onClick={() => {
                          setPartnerBlurred(false);
                          setAutoUnblur(true);
                          autoUnblurRef.current = true;
                          try {
                            window.sessionStorage.setItem('hothat_auto_unblur', 'true');
                          } catch {
                            // ignore
                          }
                        }}
                        className="flex flex-col items-center gap-2 rounded-3xl border border-white/15 bg-black/60 px-6 py-4 backdrop-blur-md transition hover:bg-black/80 active:scale-[0.95]"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white">
                          <Eye className="h-5 w-5" />
                        </span>
                        <span className="text-sm font-bold text-white">Tap to Unblur</span>
                        <span className="text-[11px] text-slate-300">একবার ট্যাপ করলেই পরের ম্যাচ ক্লিয়ার থাকবে</span>
                      </button>
                    </div>
                  )}
                </>
              ) : status === 'matched' ? (
                <div className="flex flex-col items-center text-slate-300">
                  <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-[#006A4E]" />
                  <p className="mt-2.5 text-xs">Connecting video...</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 px-4 text-center">
                  <p data-testid="stopped-indicator" className="text-base font-bold text-slate-200">
                    Stopped
                  </p>
                  <p className="text-xs text-slate-400">কল বন্ধ আছে</p>
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleNext}
                      className="inline-flex items-center gap-1.5 rounded-2xl bg-[#006A4E] px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-[#007f5d] active:scale-[0.96]"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                      Start
                    </button>
                    <button
                      type="button"
                      data-testid="go-home-btn"
                      onClick={onExitToGate}
                      className="inline-flex items-center gap-1.5 rounded-2xl border border-white/15 bg-white/[0.06] px-5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.12] active:scale-[0.96]"
                    >
                      <Home className="h-3.5 w-3.5" />
                      Home
                    </button>
                  </div>
                </div>
              )}

              {/* Top-Left Glass Status Pill */}
              <div className="absolute left-3 top-3 z-30 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                  <span className={`animate-live-dot h-1.5 w-1.5 rounded-full ${statusDotColor}`} />
                  {statusPillLabel}
                </span>
                {status === 'matched' && !webrtc.partnerMicOn && (
                  <span
                    data-testid="stranger-mic-off-pill"
                    className="inline-flex items-center gap-1 rounded-full bg-[#F42A41]/90 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-md"
                  >
                    <MicOff className="h-3 w-3" />
                    Mic Off
                  </span>
                )}
                {commonInterests.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-[#006A4E]/85 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md"
                  >
                    #{tag}
                  </span>
                ))}
              </div>

              {/* Top-Right Glass Controls: HD/Eco, Match Sound, Re-blur */}
              <div className="absolute right-3 top-3 z-30 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={webrtc.toggleEcoMode}
                  title="Low-Data Mode"
                  className={`rounded-full px-2.5 py-1 text-[10px] font-bold backdrop-blur-md transition active:scale-[0.95] ${
                    webrtc.ecoMode
                      ? 'bg-[#006A4E] text-white'
                      : 'bg-black/55 text-slate-200 hover:bg-black/75'
                  }`}
                >
                  {webrtc.ecoMode ? 'Eco' : 'HD'}
                </button>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((v) => !v)}
                  aria-label="Toggle match sound"
                  className="rounded-full bg-black/55 p-1.5 text-slate-200 backdrop-blur-md transition hover:bg-black/75 active:scale-[0.95]"
                >
                  {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5 text-slate-400" />}
                </button>
                {status === 'matched' && webrtc.remoteStream && !partnerBlurred && (
                  <button
                    type="button"
                    onClick={() => {
                      setPartnerBlurred(true);
                      setAutoUnblur(false);
                      autoUnblurRef.current = false;
                      try {
                        window.sessionStorage.setItem('hothat_auto_unblur', 'false');
                      } catch {
                        // ignore
                      }
                    }}
                    title="Re-enable Safety Blur"
                    aria-label="Re-blur video"
                    className="rounded-full bg-black/55 p-1.5 text-slate-200 backdrop-blur-md transition hover:bg-black/75 active:scale-[0.95]"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* DESKTOP: Subtle Block / Report pill bottom-left of Stranger video */}
              <div className="absolute bottom-3 left-3 z-30 hidden items-center gap-1.5 md:flex">
                <button
                  type="button"
                  disabled={status !== 'matched' && !canReportRecent}
                  onClick={handleBlock}
                  className="inline-flex items-center gap-1 rounded-full bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-slate-200 backdrop-blur-md transition hover:bg-black/85 active:scale-[0.95] disabled:opacity-30"
                >
                  <Ban className="h-3 w-3" />
                  Block
                </button>
                <button
                  type="button"
                  disabled={status !== 'matched' && !canReportRecent}
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full bg-[#F42A41]/90 px-3 py-1.5 text-[11px] font-bold text-white backdrop-blur-md transition hover:bg-[#F42A41] active:scale-[0.95] disabled:opacity-30"
                >
                  <Flag className="h-3 w-3" />
                  Report
                </button>
              </div>

              {/* MOBILE: Bottom-Left Floating Last Message + Chat Pill + Swipe Hint */}
              <div className="absolute bottom-3 left-3 right-24 z-30 flex flex-col items-start gap-1.5 md:hidden">
                {lastChatPreview && !mobileChatOpen && (
                  <button
                    type="button"
                    onClick={() => setMobileChatOpen(true)}
                    className="max-w-full truncate rounded-full bg-black/60 px-3 py-1 text-[11px] text-slate-100 backdrop-blur-md"
                  >
                    {lastChatPreview.text}
                  </button>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMobileChatOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md active:scale-[0.95]"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-400" />
                    Chat
                  </button>
                  <span className="inline-flex items-center gap-1 text-[10px] text-white/65">
                    <ArrowLeft className="h-3 w-3" />
                    Swipe left for Next
                  </span>
                </div>
              </div>

              {/* MOBILE: Bottom-Right PiP Self Preview */}
              <div className="absolute bottom-3 right-3 z-30 h-28 w-20 overflow-hidden rounded-2xl border border-white/20 bg-black shadow-2xl md:hidden">
                {webrtc.localStream && webrtc.camEnabled ? (
                  <StreamVideo
                    stream={webrtc.localStream}
                    muted
                    mirrored
                    testId="local-video-mobile"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-[#101615] text-slate-500">
                    <VideoOff className="h-4 w-4" />
                  </div>
                )}
                <span
                  className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${
                    webrtc.camEnabled ? 'bg-[#10B981]' : 'bg-[#F42A41]'
                  }`}
                />
              </div>
            </div>

            {/* C2 (DESKTOP): Equal Full-Height Self Video right beside Stranger */}
            <div className="relative hidden overflow-hidden rounded-3xl border border-white/[0.08] bg-[#101615] md:flex md:items-center md:justify-center">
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
                </div>
              )}

              <span className="absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                You
              </span>

              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-black/60 p-1 backdrop-blur-md">
                <button
                  type="button"
                  data-testid="toggle-mic-btn"
                  onClick={webrtc.toggleMic}
                  title="Mute (M)"
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold transition active:scale-[0.95] ${
                    webrtc.micEnabled ? 'text-white hover:bg-white/10' : 'bg-[#F42A41] text-white'
                  }`}
                >
                  {webrtc.micEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                  {webrtc.micEnabled ? 'Mic' : 'Muted'}
                </button>
                <button
                  type="button"
                  data-testid="toggle-cam-btn"
                  onClick={webrtc.toggleCam}
                  title="Camera (V)"
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold transition active:scale-[0.95] ${
                    webrtc.camEnabled ? 'text-white hover:bg-white/10' : 'bg-[#F42A41] text-white'
                  }`}
                >
                  {webrtc.camEnabled ? (
                    <VideoIcon className="h-3.5 w-3.5" />
                  ) : (
                    <VideoOff className="h-3.5 w-3.5" />
                  )}
                  Cam
                </button>
                <button
                  type="button"
                  onClick={() => void webrtc.flipCamera()}
                  title="Flip Camera"
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-white/10 active:scale-[0.95]"
                >
                  <RefreshCcw className="h-3.5 w-3.5" />
                  Flip
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT SIDEBAR (Desktop): Full-Height Text Chat + [Next | Stop] Buttons Below */}
          <div className="hidden min-h-0 flex-col gap-2.5 md:flex">
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/[0.08] bg-[#101615]">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <span className="text-xs font-bold text-white">Chat</span>
                <span className="text-[11px] text-slate-500">সেভ হয় না</span>
              </div>

              <div
                data-testid="chat-messages"
                className="clean-scroll min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain touch-pan-y p-3.5 text-xs"
              >
                {webrtc.messages.length === 0 && (
                  <p className="py-10 text-center text-xs text-slate-500">
                    {status === 'matched' ? 'Say hi!' : 'Stopped'}
                  </p>
                )}
                {webrtc.messages.map((m) =>
                  m.sender === 'system' ? (
                    <div key={m.id} className="py-1 text-center text-[11px] text-emerald-400/80">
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
                            ? 'bg-[#006A4E] font-medium text-white'
                            : 'bg-white/[0.07] text-slate-100'
                        }`}
                      >
                        {m.text}
                      </div>
                    </div>
                  ),
                )}
                {webrtc.partnerTyping && (
                  <div className="text-[11px] italic text-slate-400">লিখছে...</div>
                )}
                <div ref={desktopChatBottomRef} />
              </div>

              <form
                onSubmit={handleSendChat}
                className="flex items-center gap-2 border-t border-white/[0.06] p-2.5"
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
                  placeholder={status === 'matched' ? 'Type a message...' : 'Waiting...'}
                  className="flex-1 rounded-2xl border border-white/[0.08] bg-black/30 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#006A4E] focus:outline-none disabled:opacity-40"
                />
                <button
                  type="submit"
                  data-testid="chat-send-btn"
                  disabled={status !== 'matched' || !chatInput.trim()}
                  aria-label="Send"
                  className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#006A4E] text-white transition hover:bg-[#007f5d] active:scale-[0.95] disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
            </section>

            {/* [Next | Stop] directly under Text Chat on Desktop per user sketch */}
            <div className="grid shrink-0 grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="next-btn"
                onClick={handleNext}
                className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#006A4E] py-3.5 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-[#007f5d] active:scale-[0.97]"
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

              <button
                type="button"
                data-testid="stop-btn"
                disabled={status === 'stopped'}
                onClick={handleStop}
                className="flex items-center justify-center gap-1.5 rounded-2xl border border-white/[0.12] bg-[#101615] py-3.5 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] active:scale-[0.97] disabled:opacity-35"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOBILE: Collapsible Slide-Up Chat Drawer */}
      {mobileChatOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-sm md:hidden"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
        >
          <div className="animate-slide-up-sheet flex h-[62dvh] max-h-[82dvh] flex-col overflow-hidden rounded-t-3xl border-t border-white/10 bg-[#101615] shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-white">Chat</span>
                <span className="text-[11px] text-slate-500">সেভ হয় না</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileChatOpen(false)}
                aria-label="Close chat"
                className="rounded-full p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="clean-scroll min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain touch-pan-y p-3.5 text-xs"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              {webrtc.messages.map((m) =>
                m.sender === 'system' ? (
                  <div key={m.id} className="py-1 text-center text-[11px] text-emerald-400/80">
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
                          ? 'bg-[#006A4E] font-medium text-white'
                          : 'bg-white/[0.07] text-slate-100'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                ),
              )}
              {webrtc.partnerTyping && (
                <div className="text-[11px] italic text-slate-400">লিখছে...</div>
              )}
              <div ref={chatBottomRef} />
            </div>

            <form
              onSubmit={handleSendChat}
              className="flex items-center gap-2 border-t border-white/[0.06] p-3"
            >
              <input
                type="text"
                disabled={status !== 'matched'}
                value={chatInput}
                maxLength={500}
                onChange={(e) => {
                  setChatInput(e.target.value);
                  webrtc.sendTypingState(e.target.value.length > 0);
                }}
                placeholder="Type a message..."
                className="flex-1 rounded-2xl border border-white/[0.08] bg-black/30 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-[#006A4E] focus:outline-none"
              />
              <button
                type="submit"
                disabled={status !== 'matched' || !chatInput.trim()}
                aria-label="Send"
                className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#006A4E] text-white active:scale-[0.95] disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Mobile-Only Bottom Thumb-Zone Action Bar (Desktop has [Next | Stop] under Chat) */}
      {status !== 'searching' && (
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] bg-[#0B0F0E] px-3 py-2.5 md:hidden">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="stop-btn"
              disabled={status === 'stopped'}
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-2xl border border-white/[0.12] px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.07] active:scale-[0.96] disabled:opacity-35"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </button>

            <button
              type="button"
              data-testid="next-btn"
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#006A4E] px-6 py-2.5 text-xs font-bold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-[#007f5d] active:scale-[0.96]"
            >
              {status === 'stopped' ? (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Start
                </>
              ) : (
                <>
                  <SkipForward className="h-3.5 w-3.5 fill-current" />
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
              className="inline-flex items-center gap-1.5 rounded-2xl border border-white/[0.12] px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/[0.07] active:scale-[0.96] disabled:opacity-30"
            >
              <Ban className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Block</span>
            </button>

            <button
              type="button"
              data-testid="report-btn"
              disabled={status !== 'matched' && !canReportRecent}
              onClick={() => setReportOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-[#F42A41] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-500 active:scale-[0.96] disabled:opacity-30"
            >
              <Flag className="h-3.5 w-3.5" />
              Report
            </button>
          </div>
        </footer>
      )}

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onSubmit={handleReportSubmit}
      />
      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} />
    </div>
  );
}
