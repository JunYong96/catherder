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
  confirmQuit(update?: boolean): void;
  update: {
    getState(): Promise<import('../../shared/protocol').UpdateState>;
    check(): Promise<void>;
    download(): Promise<void>;
    onState(cb: (s: import('../../shared/protocol').UpdateState) => void): () => void;
  };
  pickFolder(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  openSessionDir(sessionId: string): Promise<boolean>;
  openUrl(url: string): Promise<boolean>;
  openPath(text: string, cwd: string): Promise<import('../../shared/protocol').OpenPathResult>;
  trashSession(sessionId: string): Promise<{ ok: true } | { ok: false; reason: 'notFound' | 'running' | 'statusUnknown' | 'trashFailed' }>;
  notify(n: { title: string; body: string; silent: boolean; terminalId?: number }): void;
  notifySupported(): Promise<boolean>;
  onNotifyClicked(cb: (terminalId: number) => void): () => void;
  keepAwake(on: boolean): void;
  setZoom(factor: number): void;
}

/** 앱 버전(package.json). 빌드 때 electron.vite.config.ts의 define으로 채운다 */
declare const __APP_VERSION__: string;

interface Window {
  catherder: CatHerderBridge;
}
