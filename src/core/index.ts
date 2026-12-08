// Core 프로세스 진입점. Electron utilityProcess로 실행된다.
// 규칙: electron을 import하지 않는다(타입 포함). 나중에 상주 데몬으로 옮길 때 이 파일의 전송 계층만 바꾼다.
import type { EventName, Events, Message, Transport } from '../shared/protocol';
import os from 'node:os';
import { createClaudeAdapter } from './agents/claude/adapter';
import { defaultClaudeHome } from './agents/claude/home';
import { perf } from './perf';
import { platform } from './platform';
import { RpcConnection } from './rpc/server';
import { CoreService } from './service';

/** utilityProcess가 받는 MessagePortMain의 필요한 부분만 구조적으로 정의한다 */
interface PortLike {
  on(event: 'message', cb: (e: { data: unknown }) => void): void;
  on(event: 'close', cb: () => void): void;
  postMessage(msg: unknown): void;
  start(): void;
}
interface ParentPort {
  on(event: 'message', cb: (e: { data: unknown; ports: PortLike[] }) => void): void;
}

const log = (msg: string) => process.stderr.write(`[core] ${msg}\n`);

function portTransport(port: PortLike): Transport {
  return {
    send: (m) => port.postMessage(m),
    onMessage: (cb) => port.on('message', (e) => cb(e.data as Message)),
    onClose: (cb) => port.on('close', cb),
  };
}

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
if (!parentPort) {
  log('utilityProcess 밖에서 실행됐습니다. Core는 앱(Main)이 띄워야 합니다.');
  process.exit(1);
}

let service: CoreService | undefined;
const uiConnections = new Set<RpcConnection>();
const emit = <E extends EventName>(name: E, payload: Events[E]) => {
  if (name === 'sessions.changed') perf.count('sessions.changed'); // 목록 갱신 빈도 측정
  uiConnections.forEach((c) => c.emit(name, payload));
};

parentPort.on('message', (e) => {
  const msg = e.data as { t: string; userDataDir?: string };
  const port = e.ports[0];
  if (msg.t === 'init' && msg.userDataDir && port && !service) {
    // 어댑터와 사용량·통계·계정이 같은 Claude 설정 폴더를 보게 한다(계정 전환 시 이 값을 바꾼다)
    const claudeHome = defaultClaudeHome();
    service = new CoreService({ userDataDir: msg.userDataDir, platform, adapters: [createClaudeAdapter(platform, os.homedir(), claudeHome)], emit, log, claudeHome });
    // Main 연결: 요청만 처리하고 이벤트는 보내지 않는다
    new RpcConnection(portTransport(port), service, log, () => {});
    port.start();
    service
      .start()
      .then(() => log(`준비 완료 (프로세스 시작 후 ${Math.round(process.uptime() * 1000)}ms)`))
      .catch((err) => log(`시작 실패: ${(err as Error).message}`));
  } else if (msg.t === 'renderer-port' && port && service) {
    const conn: RpcConnection = new RpcConnection(portTransport(port), service, log, () => uiConnections.delete(conn));
    uiConnections.add(conn);
    port.start();
  }
});

process.on('uncaughtException', (err) => log(`처리되지 않은 예외: ${err.stack ?? err.message}`));
