import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ClientSignal,
  getApiBaseUrl,
  getTestIpParam,
  type IceServerConfig,
  type TurnResponse,
} from '../lib/protocol';
import { parseDataChannelMessage, sanitizeChatText } from '../lib/sanitize';

export interface ChatMessage {
  id: string;
  sender: 'me' | 'stranger' | 'system';
  text: string;
  ts: number;
}

interface UseWebRTCOptions {
  sessionToken: string;
  demoMode?: boolean;
  hideIpRelayOnly: boolean;
  sendSignal: (msg: ClientSignal) => boolean;
}

const FALLBACK_ICE_SERVERS: IceServerConfig[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const VIDEO_HD_BITRATE_BPS = 500_000; // ~500 kbps HD mode
const VIDEO_ECO_BITRATE_BPS = 220_000; // ~220 kbps Eco/Low-Data mode for mobile data & TURN savings

export function useWebRTC({
  sessionToken,
  demoMode = false,
  hideIpRelayOnly,
  sendSignal,
}: UseWebRTCOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [micEnabled, setMicEnabled] = useState<boolean>(true);
  const [camEnabled, setCamEnabled] = useState<boolean>(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [ecoMode, setEcoMode] = useState<boolean>(false);
  const ecoModeRef = useRef<boolean>(false);
  ecoModeRef.current = ecoMode;
  const [rtcState, setRtcState] = useState<'idle' | 'connecting' | 'connected' | 'failed'>('idle');
  const [relayActive, setRelayActive] = useState<boolean>(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [partnerTyping, setPartnerTyping] = useState<boolean>(false);
  const [partnerMicOn, setPartnerMicOn] = useState<boolean>(true);
  const [partnerCamOn, setPartnerCamOn] = useState<boolean>(true);
  const micEnabledRef = useRef<boolean>(true);
  micEnabledRef.current = micEnabled;
  const camEnabledRef = useRef<boolean>(true);
  camEnabledRef.current = camEnabled;

  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const generationRef = useRef<number>(0);
  const cachedTurnRef = useRef<{ creds: TurnResponse; fetchedAt: number } | null>(null);
  const dcRateWindowRef = useRef<{ start: number; count: number }>({ start: 0, count: 0 });
  const typingTimeoutRef = useRef<number | undefined>(undefined);

  const addSystemMessage = useCallback((text: string) => {
    setMessages((prev) => [
      ...prev.slice(-80),
      { id: crypto.randomUUID(), sender: 'system', text, ts: Date.now() },
    ]);
  }, []);

  /**
   * Acquires 640x360 @ 24fps camera + echo-cancelled audio stream only AFTER 18+ gate acceptance.
   */
  const acquireMedia = useCallback(async () => {
    setMediaError(null);
    try {
      if (localStreamRef.current) {
        return localStreamRef.current;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640, max: 960 },
          height: { ideal: 360, max: 540 },
          frameRate: { ideal: 24, max: 24 },
          facingMode: 'user',
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      setMicEnabled(true);
      setCamEnabled(true);
      return stream;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setMediaError(
          'ক্যামেরা বা মাইক্রোফোনের অনুমতি পাওয়া যায়নি। ব্রাউজারের অ্যাড্রেস বারের ক্যামেরা আইকন থেকে Allow করে আবার চেষ্টা করুন। (Camera/Microphone permission denied.)',
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setMediaError(
          'কোনো ক্যামেরা বা মাইক্রোফোন খুঁজে পাওয়া যায়নি। ডিভাইস সংযুক্ত আছে কি না দেখুন। (No camera or microphone found.)',
        );
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setMediaError(
          'ক্যামেরা অন্য কোনো অ্যাপে ব্যবহৃত হচ্ছে। অন্য অ্যাপ বন্ধ করে আবার চেষ্টা করুন। (Camera is busy in another app.)',
        );
      } else {
        setMediaError(
          'ক্যামেরা চালু করতে সমস্যা হয়েছে। অনুগ্রহ করে Chrome বা Safari ব্রাউজার ব্যবহার করুন।',
        );
      }
      return null;
    }
  }, []);

  useEffect(() => {
    void acquireMedia();
    return () => {
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          track.stop();
        }
        localStreamRef.current = null;
      }
    };
  }, [acquireMedia]);

  const fetchIceServers = useCallback(async (): Promise<TurnResponse> => {
    if (demoMode) {
      return { iceServers: FALLBACK_ICE_SERVERS, ttl: 600, relayAvailable: false };
    }

    const now = Date.now();
    if (
      cachedTurnRef.current &&
      now - cachedTurnRef.current.fetchedAt < (cachedTurnRef.current.creds.ttl * 1000) / 2
    ) {
      return cachedTurnRef.current.creds;
    }

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${sessionToken}`,
        'Content-Type': 'application/json',
      };
      const testIp = getTestIpParam();
      if (testIp) {
        headers['X-Test-Client-IP'] = testIp;
      }

      const resp = await fetch(`${getApiBaseUrl()}/api/turn`, {
        method: 'POST',
        headers,
      });
      if (!resp.ok) {
        return { iceServers: FALLBACK_ICE_SERVERS, ttl: 300, relayAvailable: false };
      }
      const creds = (await resp.json()) as TurnResponse;
      cachedTurnRef.current = { creds, fetchedAt: now };
      return creds;
    } catch {
      return { iceServers: FALLBACK_ICE_SERVERS, ttl: 300, relayAvailable: false };
    }
  }, [demoMode, sessionToken]);

  const closePeerConnection = useCallback((clearChat = true) => {
    generationRef.current += 1;
    pendingCandidatesRef.current = [];

    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    setPartnerTyping(false);
    setPartnerMicOn(true);
    setPartnerCamOn(true);

    if (dcRef.current) {
      try {
        dcRef.current.close();
      } catch {
        // ignore
      }
      dcRef.current = null;
    }

    if (pcRef.current) {
      try {
        pcRef.current.ontrack = null;
        pcRef.current.onicecandidate = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.ondatachannel = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }

    setRemoteStream(null);
    setRtcState('idle');
    setRelayActive(false);
    if (clearChat) {
      setMessages([]);
    }
  }, []);

  useEffect(() => {
    return () => {
      closePeerConnection(true);
    };
  }, [closePeerConnection]);

  const attachDataChannel = useCallback((channel: RTCDataChannel) => {
    dcRef.current = channel;
    channel.onopen = () => {
      try {
        channel.send(
          JSON.stringify({
            type: 'media',
            mic: micEnabledRef.current,
            cam: camEnabledRef.current,
          }),
        );
      } catch {
        // ignore
      }
    };
    channel.onmessage = (ev) => {
      // Rate-limit incoming DataChannel messages to defend against peer flooding
      const now = Date.now();
      if (now - dcRateWindowRef.current.start > 3000) {
        dcRateWindowRef.current = { start: now, count: 0 };
      }
      dcRateWindowRef.current.count += 1;
      if (dcRateWindowRef.current.count > 16) {
        return;
      }

      const parsed = parseDataChannelMessage(ev.data);
      if (!parsed) return;

      if (parsed.type === 'media') {
        setPartnerMicOn(parsed.mic);
        setPartnerCamOn(parsed.cam);
        return;
      }

      if (parsed.type === 'typing') {
        setPartnerTyping(parsed.active);
        if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
        if (parsed.active) {
          typingTimeoutRef.current = window.setTimeout(() => setPartnerTyping(false), 3000);
        }
        return;
      }

      setPartnerTyping(false);
    setPartnerMicOn(true);
    setPartnerCamOn(true);
      setMessages((prev) => [
        ...prev.slice(-100),
        { id: parsed.id, sender: 'stranger', text: parsed.text, ts: parsed.ts },
      ]);
    };

    channel.onclose = () => {
      setPartnerTyping(false);
    setPartnerMicOn(true);
    setPartnerCamOn(true);
    };
  }, []);

  const capVideoBitrate = useCallback(async (pc: RTCPeerConnection, isEco = ecoModeRef.current) => {
    const targetBitrate = isEco ? VIDEO_ECO_BITRATE_BPS : VIDEO_HD_BITRATE_BPS;
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind === 'video') {
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = targetBitrate;
          await sender.setParameters(params);
        } catch {
          // Some browsers disallow setParameters before negotiation completes
        }
      }
    }
  }, []);

  const toggleEcoMode = useCallback(() => {
    setEcoMode((prev) => {
      const next = !prev;
      ecoModeRef.current = next;
      if (pcRef.current) {
        void capVideoBitrate(pcRef.current, next);
      }
      return next;
    });
  }, [capVideoBitrate]);

  const flipCamera = useCallback(async () => {
    const nextFacing: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640, max: 960 },
          height: { ideal: 360, max: 540 },
          frameRate: { ideal: 24, max: 24 },
          facingMode: nextFacing,
        },
        audio: false,
      });
      const newVideoTrack = nextStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      const currentStream = localStreamRef.current;
      if (currentStream) {
        for (const oldTrack of currentStream.getVideoTracks()) {
          oldTrack.stop();
          currentStream.removeTrack(oldTrack);
        }
        currentStream.addTrack(newVideoTrack);
        setLocalStream(new MediaStream(currentStream.getTracks()));
      } else {
        localStreamRef.current = nextStream;
        setLocalStream(nextStream);
      }

      if (pcRef.current) {
        const videoSender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(newVideoTrack);
        }
      }
      setFacingMode(nextFacing);
      setCamEnabled(true);
    } catch {
      // Single-camera desktop or permission denied; keep current stream
    }
  }, [facingMode]);

  const createPeerConnection = useCallback(
    async (initiator: boolean): Promise<{ pc: RTCPeerConnection; gen: number } | null> => {
      closePeerConnection(true);
      const myGen = generationRef.current;
      setRtcState('connecting');

      const stream = localStreamRef.current || (await acquireMedia());
      if (myGen !== generationRef.current) return null;

      const turn = await fetchIceServers();
      if (myGen !== generationRef.current) return null;

      const useRelayPolicy = hideIpRelayOnly && turn.relayAvailable;
      setRelayActive(useRelayPolicy);

      const pc = new RTCPeerConnection({
        iceServers: turn.iceServers,
        iceTransportPolicy: useRelayPolicy ? 'relay' : 'all',
        bundlePolicy: 'max-bundle',
      });
      pcRef.current = pc;

      if (stream) {
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }
      }

      const inboundStream = new MediaStream();
      pc.ontrack = (event) => {
        if (myGen !== generationRef.current) return;
        const incoming = event.streams[0];
        if (incoming) {
          setRemoteStream(incoming);
        } else {
          inboundStream.addTrack(event.track);
          setRemoteStream(new MediaStream(inboundStream.getTracks()));
        }
      };

      pc.onicecandidate = (event) => {
        if (myGen !== generationRef.current) return;
        if (event.candidate) {
          sendSignal({
            type: 'ice',
            candidate: event.candidate.toJSON(),
          });
        } else {
          sendSignal({ type: 'ice', candidate: null });
        }
      };

      pc.onconnectionstatechange = () => {
        if (myGen !== generationRef.current) return;
        const st = pc.connectionState;
        if (st === 'connected') {
          setRtcState('connected');
          void capVideoBitrate(pc);
        } else if (st === 'failed' || st === 'disconnected') {
          setRtcState('failed');
        }
      };

      if (initiator) {
        const dc = pc.createDataChannel('hothat-chat', {
          ordered: true,
          maxRetransmits: 3,
        });
        attachDataChannel(dc);
      } else {
        pc.ondatachannel = (event) => {
          if (myGen !== generationRef.current) return;
          attachDataChannel(event.channel);
        };
      }

      return { pc, gen: myGen };
    },
    [
      acquireMedia,
      attachDataChannel,
      capVideoBitrate,
      closePeerConnection,
      fetchIceServers,
      hideIpRelayOnly,
      sendSignal,
    ],
  );

  const startAsInitiator = useCallback(async () => {
    const created = await createPeerConnection(true);
    if (!created) return;
    const { pc, gen } = created;

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      if (gen !== generationRef.current || ! offer.sdp) return;
      await pc.setLocalDescription(offer);
      if (gen !== generationRef.current) return;
      sendSignal({ type: 'offer', sdp: offer.sdp });
    } catch {
      setRtcState('failed');
    }
  }, [createPeerConnection, sendSignal]);

  const prepareAsResponder = useCallback(async () => {
    await createPeerConnection(false);
  }, [createPeerConnection]);

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection, gen: number) => {
    const queued = [...pendingCandidatesRef.current];
    pendingCandidatesRef.current = [];
    for (const cand of queued) {
      if (gen !== generationRef.current) return;
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }, []);

  const handleRemoteOffer = useCallback(
    async (sdp: string) => {
      let pc = pcRef.current;
      let gen = generationRef.current;
      if (!pc || pc.signalingState === 'closed') {
        const created = await createPeerConnection(false);
        if (!created) return;
        pc = created.pc;
        gen = created.gen;
      }

      try {
        await pc.setRemoteDescription({ type: 'offer', sdp });
        if (gen !== generationRef.current) return;
        await flushPendingIce(pc, gen);

        const answer = await pc.createAnswer();
        if (gen !== generationRef.current || !answer.sdp) return;
        await pc.setLocalDescription(answer);
        if (gen !== generationRef.current) return;
        sendSignal({ type: 'answer', sdp: answer.sdp });
      } catch {
        setRtcState('failed');
      }
    },
    [createPeerConnection, flushPendingIce, sendSignal],
  );

  const handleRemoteAnswer = useCallback(
    async (sdp: string) => {
      const pc = pcRef.current;
      const gen = generationRef.current;
      if (!pc || pc.signalingState !== 'have-local-offer') return;

      try {
        await pc.setRemoteDescription({ type: 'answer', sdp });
        if (gen !== generationRef.current) return;
        await flushPendingIce(pc, gen);
        void capVideoBitrate(pc);
      } catch {
        setRtcState('failed');
      }
    },
    [capVideoBitrate, flushPendingIce],
  );

  const handleRemoteIce = useCallback(async (candidate: RTCIceCandidateInit | null) => {
    if (!candidate || !candidate.candidate) return;
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) {
      if (pendingCandidatesRef.current.length < 40) {
        pendingCandidatesRef.current.push(candidate);
      }
      return;
    }
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore invalid/late ICE candidate
    }
  }, []);

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getAudioTracks();
    const next = !micEnabled;
    for (const t of tracks) {
      t.enabled = next;
    }
    micEnabledRef.current = next;
    setMicEnabled(next);
    const dc = dcRef.current;
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify({ type: 'media', mic: next, cam: camEnabledRef.current }));
      } catch {
        // ignore
      }
    }
  }, [micEnabled]);

  const toggleCam = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const tracks = stream.getVideoTracks();
    const next = !camEnabled;
    for (const t of tracks) {
      t.enabled = next;
    }
    camEnabledRef.current = next;
    setCamEnabled(next);
    const dc = dcRef.current;
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify({ type: 'media', mic: micEnabledRef.current, cam: next }));
      } catch {
        // ignore
      }
    }
  }, [camEnabled]);

  const sendChatMessage = useCallback((rawText: string): boolean => {
    const clean = sanitizeChatText(rawText);
    if (!clean) return false;
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return false;

    const id = crypto.randomUUID();
    try {
      dc.send(JSON.stringify({ type: 'chat', id, text: clean, ts: Date.now() }));
      setMessages((prev) => [
        ...prev.slice(-100),
        { id, sender: 'me', text: clean, ts: Date.now() },
      ]);
      return true;
    } catch {
      return false;
    }
  }, []);

  const sendTypingState = useCallback((active: boolean) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return;
    try {
      dc.send(JSON.stringify({ type: 'typing', active }));
    } catch {
      // ignore
    }
  }, []);

  return {
    localStream,
    remoteStream,
    mediaError,
    retryMedia: acquireMedia,
    micEnabled,
    camEnabled,
    facingMode,
    ecoMode,
    toggleMic,
    toggleCam,
    toggleEcoMode,
    flipCamera,
    rtcState,
    relayActive,
    messages,
    addSystemMessage,
    partnerTyping,
    partnerMicOn,
    partnerCamOn,
    sendChatMessage,
    sendTypingState,
    startAsInitiator,
    prepareAsResponder,
    handleRemoteOffer,
    handleRemoteAnswer,
    handleRemoteIce,
    closePeerConnection,
  };
}
