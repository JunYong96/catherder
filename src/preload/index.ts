/// <reference lib="dom" />
// 렌더러에 노출하는 좁은 API. Core와의 통신은 Main이 넘겨 준 MessagePort로 직접 한다.
import { contextBridge, ipcRenderer, webFrame } from 'electron';

ipcRenderer.on('core-port', (e) => window.postMessage({ type: 'catherder:core-port' }, '*', e.ports));

const on = (channel: string, cb: (...args: unknown[]) => void) => {
  const listener = (_e: unknown, ...args: unknown[]) => cb(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('catherder', {
  platform: process.platform,
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
  close: () => ipcRenderer.send('win:close'),
  isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
  onMaximized: (cb: (v: boolean) => void) => on('win:maximized', (v) => cb(v as boolean)),
  onCloseRequested: (cb: () => void) => on('app:close-requested', cb),
  confirmQuit: () => ipcRenderer.send('app:quit-confirmed'),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  pickFile: () => ipcRenderer.invoke('dialog:pick-file'),
  openSessionDir: (sessionId: string) => ipcRenderer.invoke('shell:open-session-dir', sessionId),
  trashSession: (sessionId: string) => ipcRenderer.invoke('session:trash', sessionId),
  notify: (n: { title: string; body: string; silent: boolean; terminalId?: number }) => ipcRenderer.send('notify:show', n),
  notifySupported: () => ipcRenderer.invoke('notify:supported'),
  onNotifyClicked: (cb: (terminalId: number) => void) => on('notify:clicked', (id) => cb(id as number)),
  keepAwake: (on: boolean) => ipcRenderer.send('power:keep-awake', on),
  /** UI 줌 배율 (F5-4). 1 = 100% */
  setZoom: (factor: number) => webFrame.setZoomFactor(factor),
});
