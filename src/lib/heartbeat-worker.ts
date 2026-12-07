'use client';

/**
 * Creates a resilient 1-second tick loop backed by an inline Blob Web Worker.
 * Mobile browsers (iOS Safari / Android Chrome) aggressively throttle `window.setInterval`
 * when the tab is backgrounded or screen-locked, whereas Worker timers remain far more
 * reliable during active audio/chat sessions. Falls back cleanly to `window.setInterval`
 * if Worker creation is blocked.
 */
export function startResilientTicker(onTick: () => void, intervalMs = 1000): () => void {
  if (typeof window === 'undefined') return () => {};

  let worker: Worker | null = null;
  let blobUrl: string | null = null;
  let fallbackTimer: number | null = null;

  try {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      const code = `
        let t = setInterval(() => { postMessage('tick'); }, ${Math.max(250, Math.trunc(intervalMs))});
        onmessage = (e) => { if (e.data === 'stop') { clearInterval(t); close(); } };
      `;
      const blob = new Blob([code], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      worker.onmessage = () => {
        onTick();
      };
      worker.onerror = () => {
        if (worker) {
          worker.terminate();
          worker = null;
        }
        if (fallbackTimer === null) {
          fallbackTimer = window.setInterval(onTick, intervalMs);
        }
      };
    } else {
      fallbackTimer = window.setInterval(onTick, intervalMs);
    }
  } catch {
    fallbackTimer = window.setInterval(onTick, intervalMs);
  }

  return () => {
    if (worker) {
      try {
        worker.postMessage('stop');
        worker.terminate();
      } catch {
        // ignore
      }
      worker = null;
    }
    if (blobUrl) {
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        // ignore
      }
      blobUrl = null;
    }
    if (fallbackTimer !== null) {
      window.clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  };
}
