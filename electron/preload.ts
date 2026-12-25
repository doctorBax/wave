import { contextBridge, ipcRenderer } from 'electron';
import type { ActionResult, AppStateView, TrafficInfo } from '../shared/types';

const api = {
  getState: (): Promise<AppStateView> => ipcRenderer.invoke('wave:getState'),
  invoke: (type: string, payload?: unknown): Promise<ActionResult> =>
    ipcRenderer.invoke('wave:invoke', type, payload),
  onState: (cb: (state: AppStateView) => void): (() => void) => {
    const listener = (_event: unknown, state: AppStateView): void => cb(state);
    ipcRenderer.on('wave:state', listener);
    return () => ipcRenderer.removeListener('wave:state', listener);
  },
  onTraffic: (cb: (traffic: TrafficInfo) => void): (() => void) => {
    const listener = (_event: unknown, traffic: TrafficInfo): void => cb(traffic);
    ipcRenderer.on('wave:traffic', listener);
    return () => ipcRenderer.removeListener('wave:traffic', listener);
  },
};

contextBridge.exposeInMainWorld('wave', api);
