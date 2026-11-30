import {
  PROTOCOL_VERSION,
  type EventName, type Events, type Message, type Methods, type MethodName, type Notifies, type NotifyName,
} from '../../shared/protocol';

type Listener<E extends EventName> = (payload: Events[E]) => void;

/** Core와 MessagePort로 직접 통신하는 클라이언트. Core가 재시작되면 새 포트로 갈아 끼운다 */
export class CoreClient {
  private port?: MessagePort;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners = new Map<EventName, Set<Listener<never>>>();

  attach(port: MessagePort): void {
    this.port?.close();
    this.pending.forEach((p) => p.reject(new Error('Core 연결이 바뀌었습니다')));
    this.pending.clear();
    this.port = port;
    port.onmessage = (e) => this.receive(e.data as Message);
    port.start();
  }

  request<M extends MethodName>(method: M, params: Methods[M]['params']): Promise<Methods[M]['result']> {
    return new Promise((resolve, reject) => {
      if (!this.port) return reject(new Error('Core에 연결되지 않았습니다'));
      const id = ++this.seq;
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.port.postMessage({ v: PROTOCOL_VERSION, kind: 'req', id, method, params } satisfies Message);
    });
  }

  notify<N extends NotifyName>(method: N, params: Notifies[N]): void {
    this.port?.postMessage({ v: PROTOCOL_VERSION, kind: 'notify', method, params } satisfies Message);
  }

  on<E extends EventName>(name: E, fn: Listener<E>): () => void {
    const set = this.listeners.get(name) ?? new Set();
    this.listeners.set(name, set);
    set.add(fn as Listener<never>);
    return () => set.delete(fn as Listener<never>);
  }

  private receive(m: Message): void {
    if (m.kind === 'res') {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.result);
      else p.reject(new Error(m.error));
    } else if (m.kind === 'evt') {
      this.listeners.get(m.name as EventName)?.forEach((fn) => fn(m.payload as never));
    }
  }
}

export const core = new CoreClient();
