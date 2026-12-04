'use client';

/**
 * Shared WebRTC audio quality, ICE resilience, Opus SDP tuning,
 * ICE candidate batching, and shared AudioContext / RMS VAD helpers
 * used by both RoomMicStage (group mics) and WebRtcCallModal (1-on-1 calls).
 */

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let cachedRtcConfig: RTCConfiguration | null = null;

export function getRtcConfiguration(): RTCConfiguration {
  if (cachedRtcConfig) return cachedRtcConfig;

  const extraServers: RTCIceServer[] = [];
  const rawEnv = process.env.NEXT_PUBLIC_WEBRTC_ICE_SERVERS;
  if (rawEnv && rawEnv.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawEnv) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object' && 'urls' in item) {
            extraServers.push(item as RTCIceServer);
          }
        }
      }
    } catch {
      // ignore malformed env JSON
    }
  }

  cachedRtcConfig = {
    iceServers: [...extraServers, ...DEFAULT_ICE_SERVERS],
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
  return cachedRtcConfig;
}

export const VOICE_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
  sampleRate: 48000,
};

/**
 * Acquire a voice-optimized microphone stream with graceful fallback
 * on mobile browsers that reject specific constraints.
 */
export async function acquireVoiceAudioStream(
  includeVideo = false
): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('GET_USER_MEDIA_UNAVAILABLE');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: VOICE_AUDIO_CONSTRAINTS,
      video: includeVideo
        ? {
            facingMode: 'user',
            width: { ideal: 640, max: 1280 },
            height: { ideal: 480, max: 720 },
            frameRate: { ideal: 24, max: 30 },
          }
        : false,
    });
  } catch {
    return await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: includeVideo,
    });
  }
}

/**
 * Optimize Opus audio codec parameters in SDP for clear, continuous mobile voice:
 * - useinbandfec=1 : Forward Error Correction recovers dropped packets on 4G/Wi-Fi
 * - usedtx=0       : Disables Discontinuous Transmission so soft speech never cuts out
 * - maxaveragebitrate=48000 : Crisp full-band voice without saturating mobile uplinks
 * - stereo=0       : Mono voice maximizes quality per bit
 * - minptime=10    : Low packetization delay
 */
export function optimizeOpusSdp(sdp: string | undefined): string {
  if (!sdp) return '';
  const lines = sdp.split('\r\n');
  let opusPayloadType: string | null = null;

  for (const line of lines) {
    const match = /^a=rtpmap:(\d+)\s+opus\/48000/i.exec(line);
    if (match) {
      opusPayloadType = match[1];
      break;
    }
  }
  if (!opusPayloadType) return sdp;

  const fmtpPrefix = `a=fmtp:${opusPayloadType} `;
  const desiredParams: Record<string, string> = {
    minptime: '10',
    useinbandfec: '1',
    usedtx: '0',
    stereo: '0',
    'sprop-stereo': '0',
    maxaveragebitrate: '48000',
  };

  let foundFmtp = false;
  const updated = lines.map((line) => {
    if (!line.startsWith(fmtpPrefix)) return line;
    foundFmtp = true;
    const rawParams = line.slice(fmtpPrefix.length).trim();
    const kv = new Map<string, string>();
    if (rawParams) {
      for (const pair of rawParams.split(';')) {
        const trimmed = pair.trim();
        if (!trimmed) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) {
          kv.set(trimmed, '');
        } else {
          kv.set(trimmed.slice(0, eqIdx).trim(), trimmed.slice(eqIdx + 1).trim());
        }
      }
    }
    for (const [k, v] of Object.entries(desiredParams)) {
      kv.set(k, v);
    }
    const serialized = Array.from(kv.entries())
      .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
      .join(';');
    return `${fmtpPrefix}${serialized}`;
  });

  if (!foundFmtp) {
    const rtpmapIdx = updated.findIndex((l) =>
      l.startsWith(`a=rtpmap:${opusPayloadType} `)
    );
    if (rtpmapIdx !== -1) {
      const serialized = Object.entries(desiredParams)
        .map(([k, v]) => `${k}=${v}`)
        .join(';');
      updated.splice(rtpmapIdx + 1, 0, `${fmtpPrefix}${serialized}`);
    }
  }

  return updated.join('\r\n');
}

/**
 * Configure outgoing audio RTCRtpSender encoding parameters for stable voice bitrate.
 */
export async function tuneAudioSender(pc: RTCPeerConnection): Promise<void> {
  try {
    const senders = pc.getSenders();
    for (const sender of senders) {
      if (sender.track?.kind !== 'audio') continue;
      if (typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
        continue;
      }
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = 48_000;
      if ('priority' in params.encodings[0]) {
        (params.encodings[0] as RTCRtpEncodingParameters & { priority?: string }).priority = 'high';
      }
      await sender.setParameters(params).catch(() => {});
    }
  } catch {
    // ignore unsupported browser parameter mutations
  }
}

/**
 * Extract one or many ICE candidates from a WebRTC signal payload
 * (supports both batched `candidates[]` and legacy single `candidate`).
 */
export function extractIceCandidatesFromPayload(
  payloadJson: Record<string, unknown>
): RTCIceCandidateInit[] {
  const out: RTCIceCandidateInit[] = [];
  if (Array.isArray(payloadJson.candidates)) {
    for (const item of payloadJson.candidates) {
      if (item && typeof item === 'object') {
        out.push(item as RTCIceCandidateInit);
      }
    }
  }
  if (payloadJson.candidate && typeof payloadJson.candidate === 'object') {
    out.push(payloadJson.candidate as RTCIceCandidateInit);
  }
  return out;
}

/**
 * Batches trickled ICE candidates per peer/call over a short window (160ms)
 * to drastically cut signaling HTTP requests and prevent polling queue overflow.
 */
export class IceCandidateBatcher {
  private queues = new Map<string, { candidates: RTCIceCandidateInit[]; timer: number | null }>();
  private readonly flushFn: (
    key: string,
    candidates: RTCIceCandidateInit[]
  ) => void;
  private readonly delayMs: number;

  constructor(
    flushFn: (key: string, candidates: RTCIceCandidateInit[]) => void,
    delayMs = 160
  ) {
    this.flushFn = flushFn;
    this.delayMs = delayMs;
  }

  push(key: string, candidate: RTCIceCandidateInit) {
    let entry = this.queues.get(key);
    if (!entry) {
      entry = { candidates: [], timer: null };
      this.queues.set(key, entry);
    }
    entry.candidates.push(candidate);
    if (entry.candidates.length >= 12) {
      this.flush(key);
      return;
    }
    if (entry.timer === null && typeof window !== 'undefined') {
      entry.timer = window.setTimeout(() => {
        this.flush(key);
      }, this.delayMs);
    }
  }

  flush(key: string) {
    const entry = this.queues.get(key);
    if (!entry) return;
    if (entry.timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(entry.timer);
      entry.timer = null;
    }
    const batch = entry.candidates.splice(0, entry.candidates.length);
    this.queues.delete(key);
    if (batch.length > 0) {
      this.flushFn(key, batch);
    }
  }

  clear(key?: string) {
    if (key !== undefined) {
      const entry = this.queues.get(key);
      if (entry?.timer !== null && entry?.timer !== undefined && typeof window !== 'undefined') {
        window.clearTimeout(entry.timer);
      }
      this.queues.delete(key);
      return;
    }
    for (const entry of this.queues.values()) {
      if (entry.timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(entry.timer);
      }
    }
    this.queues.clear();
  }
}

/**
 * Shared singleton AudioContext so multiple simultaneous mic speakers
 * never exceed mobile browser AudioContext limits (typically 6 max).
 */
let sharedAudioCtx: AudioContext | null = null;

export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export function unlockSharedAudioContext(): void {
  const ctx = getSharedAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

/**
 * Compute true time-domain RMS amplitude (0.0 .. 1.0) from an AnalyserNode.
 * Far more accurate and responsive for speech detection than averaging all FFT bins.
 */
export function computeTimeDomainRms(
  analyser: AnalyserNode,
  buf: Uint8Array<ArrayBuffer>
): number {
  analyser.getByteTimeDomainData(buf);
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) {
    const centered = (buf[i] - 128) / 128;
    sumSq += centered * centered;
  }
  return Math.sqrt(sumSq / buf.length);
}
