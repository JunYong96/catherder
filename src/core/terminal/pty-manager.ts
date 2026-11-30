import * as pty from 'node-pty';

/** 렌더러가 아직 화면에 쓰지 않은 글자 수가 HIGH를 넘으면 PTY 읽기를 멈추고, LOW 아래로 내려가면 재개한다 */
const HIGH = 256 * 1024;
const LOW = 64 * 1024;

export interface PtyHandle {
  id: number;
  pid: number;
  shellPath: string;
}

interface Entry extends PtyHandle {
  p: pty.IPty;
  pending: number;
  paused: boolean;
  exited: boolean;
  /** 이미 닫기를 요청함. 내장 ConPTY(useConptyDll)는 같은 PTY를 두 번 닫으면 멈출 수 있어 한 번만 닫는다 */
  killed: boolean;
}

export interface SpawnOptions {
  shellPath: string;
  args: string[];
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string>;
}

/** PTY 생성·입출력·크기 변경·종료만 맡는다. 에이전트·세션 판단은 하지 않는다 */
export class PtyManager {
  private entries = new Map<number, Entry>();
  private seq = 0;

  constructor(
    private readonly onData: (id: number, data: string) => void,
    private readonly onExit: (id: number, code: number) => void,
  ) {}

  spawn(o: SpawnOptions): PtyHandle {
    const p = pty.spawn(o.shellPath, o.args, {
      name: 'xterm-256color',
      cols: clampSize(o.cols, 80),
      rows: clampSize(o.rows, 24),
      cwd: o.cwd,
      env: o.env,
      // Windows: OS 내장 ConPTY 대신 node-pty에 들어 있는 최신 ConPTY(conpty.dll + OpenConsole.exe)를 쓴다.
      // Windows 10의 내장 ConPTY에서는 claude가 전체 화면(마우스 휠 스크롤) 모드를 켜지 않아,
      // 재개한 세션의 지난 대화를 스크롤할 수 없었다(2026-11-30 확인). macOS에서는 무시되는 옵션이다.
      useConptyDll: process.platform === 'win32',
    });
    const id = ++this.seq;
    const e: Entry = { id, pid: p.pid, shellPath: o.shellPath, p, pending: 0, paused: false, exited: false, killed: false };
    this.entries.set(id, e);
    p.onData((d) => {
      e.pending += d.length;
      this.onData(id, d);
      if (!e.paused && e.pending > HIGH) {
        e.paused = true;
        p.pause();
      }
    });
    p.onExit(({ exitCode }) => {
      e.exited = true;
      this.entries.delete(id);
      this.onExit(id, exitCode);
    });
    return { id, pid: p.pid, shellPath: o.shellPath };
  }

  write(id: number, data: string): void {
    this.entries.get(id)?.p.write(data);
  }

  resize(id: number, cols: number, rows: number): void {
    const e = this.entries.get(id);
    if (!e || e.exited) return;
    try {
      e.p.resize(clampSize(cols, 80), clampSize(rows, 24));
    } catch {
      // 종료 직전의 PTY에 크기 변경이 들어오는 경우
    }
  }

  ack(id: number, chars: number): void {
    const e = this.entries.get(id);
    if (!e) return;
    e.pending = Math.max(0, e.pending - chars);
    if (e.paused && e.pending < LOW) {
      e.paused = false;
      e.p.resume();
    }
  }

  has(id: number): boolean {
    return this.entries.has(id);
  }

  /** PTY를 닫는다. 자식 프로세스도 함께 정리된다(스파이크 6.2) */
  kill(id: number): void {
    const e = this.entries.get(id);
    if (!e || e.killed) return;
    e.killed = true;
    try {
      e.p.kill();
    } catch {
      // node-pty가 종료 중 'AttachConsole failed'를 내는 경우가 있다(스파이크 3장). 정리는 계속된다
    }
  }

  killAll(): void {
    for (const id of [...this.entries.keys()]) this.kill(id);
  }

  /** 출력이 시작된 뒤 잠잠해질 때까지 기다린다(셸 프롬프트 준비). 최대 maxMs */
  waitForQuiet(id: number, quietMs: number, maxMs: number): Promise<void> {
    const e = this.entries.get(id);
    if (!e) return Promise.resolve();
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        clearTimeout(timer);
        clearTimeout(cap);
        sub.dispose();
        resolve();
      };
      const sub = e.p.onData(() => {
        clearTimeout(timer);
        timer = setTimeout(done, quietMs);
      });
      const cap = setTimeout(done, maxMs);
    });
  }
}

function clampSize(n: number, fallback: number): number {
  return Number.isInteger(n) && n >= 2 && n <= 1000 ? n : fallback;
}
