import path from 'node:path';
import { MessageChannelMain, utilityProcess, type MessagePortMain, type UtilityProcess, type WebContents } from 'electron';
import { PROTOCOL_VERSION, type Message, type Methods, type MethodName } from '../shared/protocol';

const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS = 3;

/**
 * Core(utilityProcess)를 띄우고 감시한다.
 * 렌더러와 Core는 MessageChannelMain으로 직접 연결하고 Main은 빠진다(터미널 출력이 Main을 거치지 않음).
 */
export class CoreHost {
  private proc?: UtilityProcess;
  private port?: MessagePortMain;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private restarts: number[] = [];
  private stopping = false;

  constructor(
    private readonly userDataDir: string,
    private readonly log: (msg: string) => void,
    /** 비정상 종료 후 재시작했을 때(렌더러에 새 포트를 넘겨야 함). false면 재시작을 포기한 것 */
    private readonly onRestart: (ok: boolean) => void,
  ) {}

  start(): void {
    const proc = utilityProcess.fork(path.join(__dirname, 'core.js'), [], { serviceName: 'CatHerder Core', stdio: 'pipe' });
    this.proc = proc;
    const t0 = Date.now();
    proc.once('spawn', () => this.log(`Core 프로세스 생성 (${Date.now() - t0}ms)`));
    proc.stdout?.on('data', (d: Buffer) => this.log(d.toString().trimEnd()));
    proc.stderr?.on('data', (d: Buffer) => this.log(d.toString().trimEnd()));
    proc.on('exit', (code) => this.onExit(proc, code));

    const { port1, port2 } = new MessageChannelMain();
    proc.postMessage({ t: 'init', userDataDir: this.userDataDir }, [port1]);
    this.port = port2;
    port2.on('message', (e) => this.onMessage(e.data as Message));
    port2.start();
  }

  connectRenderer(wc: WebContents): void {
    if (!this.proc) return;
    const { port1, port2 } = new MessageChannelMain();
    this.proc.postMessage({ t: 'renderer-port' }, [port1]);
    wc.postMessage('core-port', null, [port2]);
  }

  request<M extends MethodName>(method: M, params: Methods[M]['params'], timeoutMs = 10_000): Promise<Methods[M]['result']> {
    return new Promise((resolve, reject) => {
      if (!this.port) return reject(new Error('Core가 실행 중이 아닙니다'));
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Core 응답 시간 초과: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as Methods[M]['result']);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.port.postMessage({ v: PROTOCOL_VERSION, kind: 'req', id, method, params });
    });
  }

  stop(): void {
    this.stopping = true;
    this.proc?.kill();
  }

  private onMessage(m: Message): void {
    if (m.kind !== 'res') return;
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.ok) p.resolve(m.result);
    else p.reject(new Error(m.error));
  }

  private onExit(proc: UtilityProcess, code: number): void {
    if (proc !== this.proc) return;
    this.port?.close();
    this.port = undefined;
    this.pending.forEach((p) => p.reject(new Error('Core가 종료됐습니다')));
    this.pending.clear();
    if (this.stopping) return;
    this.log(`Core가 비정상 종료됨 (코드 ${code})`);
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.restarts.length >= MAX_RESTARTS) {
      this.onRestart(false);
      return;
    }
    this.restarts.push(now);
    this.start();
    this.onRestart(true);
  }
}
