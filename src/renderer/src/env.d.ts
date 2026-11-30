/// <reference types="vite/client" />

/** preload가 노출한 API (src/preload/index.ts) */
interface CatHerderBridge {
  platform: string;
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  isMaximized(): Promise<boolean>;
  onMaximized(cb: (v: boolean) => void): () => void;
  onCloseRequested(cb: () => void): () => void;
  confirmQuit(): void;
  pickFolder(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  openSessionDir(sessionId: string): Promise<boolean>;
  trashSession(sessionId: string): Promise<{ ok: true } | { ok: false; reason: 'notFound' | 'running' | 'statusUnknown' | 'trashFailed' }>;
  notify(n: { title: string; body: string; silent: boolean; terminalId?: number }): void;
  notifySupported(): Promise<boolean>;
  onNotifyClicked(cb: (terminalId: number) => void): () => void;
  keepAwake(on: boolean): void;
  setZoom(factor: number): void;
}

interface Window {
  catherder: CatHerderBridge;
}
