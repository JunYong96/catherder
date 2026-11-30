import { PROTOCOL_VERSION, type EventName, type Events, type Message, type MethodName, type NotifyName, type Transport } from '../../shared/protocol';
import { METHOD_SCHEMAS, NOTIFY_SCHEMAS } from './validate';

export interface RpcHandler {
  request(method: MethodName, params: unknown): unknown;
  notify(method: NotifyName, params: unknown): void;
}

/** 전송 계층 하나(렌더러 또는 Main)와의 연결. 메시지는 스키마로 검증한 뒤 처리한다 */
export class RpcConnection {
  private closed = false;

  constructor(
    private readonly transport: Transport,
    private readonly handler: RpcHandler,
    private readonly log: (msg: string) => void,
    onClose: () => void,
  ) {
    transport.onMessage((m) => void this.receive(m));
    transport.onClose(() => {
      this.closed = true;
      onClose();
    });
  }

  emit<E extends EventName>(name: E, payload: Events[E]): void {
    if (!this.closed) this.transport.send({ v: PROTOCOL_VERSION, kind: 'evt', name, payload });
  }

  private async receive(m: Message): Promise<void> {
    if (!m || typeof m !== 'object') return;
    if (m.v !== PROTOCOL_VERSION) {
      this.log(`프로토콜 버전 불일치: ${String(m.v)}`);
      if (m.kind === 'req') this.reply(m.id, false, `프로토콜 버전이 맞지 않습니다 (core ${PROTOCOL_VERSION})`);
      return;
    }
    if (m.kind === 'notify') {
      const schema = NOTIFY_SCHEMAS[m.method as NotifyName];
      if (!schema) return;
      try {
        schema(m.params, m.method);
        this.handler.notify(m.method as NotifyName, m.params);
      } catch (e) {
        this.log(`알림 처리 실패 ${m.method}: ${(e as Error).message}`);
      }
      return;
    }
    if (m.kind !== 'req' || !Number.isInteger(m.id)) return;
    const schema = METHOD_SCHEMAS[m.method as MethodName];
    if (!schema) return this.reply(m.id, false, `알 수 없는 메서드: ${m.method}`);
    try {
      schema(m.params ?? {}, m.method);
      const result = await this.handler.request(m.method as MethodName, m.params ?? {});
      this.reply(m.id, true, result ?? null);
    } catch (e) {
      this.reply(m.id, false, (e as Error).message);
    }
  }

  private reply(id: number, ok: boolean, value: unknown): void {
    if (this.closed) return;
    this.transport.send(ok ? { v: PROTOCOL_VERSION, kind: 'res', id, ok: true, result: value } : { v: PROTOCOL_VERSION, kind: 'res', id, ok: false, error: String(value) });
  }
}
