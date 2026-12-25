import type { ActionResult, AppStateView, TrafficInfo } from '../shared/types';
import { createMockBridge } from './mock';

export interface WaveBridge {
  getState(): Promise<AppStateView>;
  invoke(type: string, payload?: unknown): Promise<ActionResult>;
  onState(cb: (state: AppStateView) => void): () => void;
  onTraffic(cb: (traffic: TrafficInfo) => void): () => void;
}

declare global {
  interface Window {
    wave?: WaveBridge;
  }
}

/**
 * In Electron the preload script exposes `window.wave`. In a plain browser (vite dev preview and
 * screenshot script) a demo bridge takes its place.
 */
export function getBridge(): WaveBridge {
  if (typeof window !== 'undefined' && window.wave) return window.wave;
  return createMockBridge();
}
