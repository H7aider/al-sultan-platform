import type { Browser, BrowserContext, Page, ViewportSize } from '@playwright/test';
import { BASE_URL } from './env';

export interface DualSessionPair {
  contextA: BrowserContext;
  contextB: BrowserContext;
  pageA: Page;
  pageB: Page;
}

export interface DualContextOptions {
  viewportA?: ViewportSize;
  viewportB?: ViewportSize;
  locale?: string;
  timezoneId?: string;
}

export async function createDualContexts(
  browser: Browser,
  options: DualContextOptions = {}
): Promise<DualSessionPair> {
  const locale = options.locale ?? 'ar-SA';
  const timezoneId = options.timezoneId ?? 'Asia/Riyadh';
  const viewportA = options.viewportA ?? { width: 1440, height: 900 };
  const viewportB = options.viewportB ?? { width: 1440, height: 900 };

  const contextA = await browser.newContext({
    baseURL: BASE_URL,
    locale,
    timezoneId,
    viewport: viewportA,
    permissions: ['microphone', 'camera'],
  });

  const contextB = await browser.newContext({
    baseURL: BASE_URL,
    locale,
    timezoneId,
    viewport: viewportB,
    permissions: ['microphone', 'camera'],
  });

  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  return { contextA, contextB, pageA, pageB };
}

export async function closeDualContexts(pair: DualSessionPair): Promise<void> {
  await Promise.all([
    pair.contextA.close().catch(() => {}),
    pair.contextB.close().catch(() => {}),
  ]);
}

export interface WebRtcCapabilityProbe {
  hasRTCPeerConnection: boolean;
  hasMediaDevices: boolean;
  audioTracks: number;
  videoTracks: number;
}

export async function probeBrowserWebRtcCapabilities(
  page: Page,
  options: { requestVideo?: boolean } = {}
): Promise<WebRtcCapabilityProbe> {
  return page.evaluate(async (requestVideo) => {
    const hasRTCPeerConnection = typeof window.RTCPeerConnection === 'function';
    const hasMediaDevices = Boolean(
      typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia
    );
    let audioTracks = 0;
    let videoTracks = 0;

    if (hasMediaDevices) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: Boolean(requestVideo),
        });
        audioTracks = stream.getAudioTracks().length;
        videoTracks = stream.getVideoTracks().length;
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // leave 0 counts if unavailable
      }
    }

    return {
      hasRTCPeerConnection,
      hasMediaDevices,
      audioTracks,
      videoTracks,
    };
  }, Boolean(options.requestVideo));
}

export async function createLocalPeerOfferSample(page: Page): Promise<{
  type: string;
  sdpLength: number;
}> {
  return page.evaluate(async () => {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      stream.getTracks().forEach((t) => t.stop());
      return {
        type: offer.type,
        sdpLength: offer.sdp?.length ?? 0,
      };
    } finally {
      pc.close();
    }
  });
}
