import { monitorEventLoopDelay, type ELDHistogram } from 'node:perf_hooks';

/**
 * 이벤트 루프 지연이 이 값 이상이면 다른 기록이 없어도 남긴다.
 * Windows는 한가한 프로세스의 타이머를 몰아 깨워 아무 일이 없어도 최대 100ms 가까이 나온다(2026-12-08 측정). 그보다 확실히 큰 멈춤만 잡는다
 */
const LAG_REPORT_MS = 250;

/**
 * 성능 측정 로그. 구간별 횟수·합계·최대 시간과 개수 카운터, 이벤트 루프 지연을 모아 주기마다 한 줄로 남긴다.
 * Core는 터미널 출력도 전달하므로 이벤트 루프 지연은 곧 터미널 출력 지연이다.
 * 그 주기에 기록이 없으면 남기지 않는다. start 전에는 모으기만 하고 남기지 않는다(테스트 등)
 */
export class PerfLog {
  private spans = new Map<string, { n: number; total: number; max: number }>();
  private counts = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private lag?: ELDHistogram;
  private log?: (msg: string) => void;
  private since = Date.now();

  start(log: (msg: string) => void, intervalMs = 30_000): void {
    this.log = log;
    this.spans.clear();
    this.counts.clear();
    this.since = Date.now();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.flush(), intervalMs);
    this.timer.unref();
    this.lag?.disable();
    this.lag = monitorEventLoopDelay({ resolution: 20 });
    this.lag.enable();
  }

  stop(): void {
    clearInterval(this.timer);
    this.flush();
    this.lag?.disable();
    this.lag = undefined;
    this.log = undefined;
  }

  span(label: string, ms: number): void {
    const s = this.spans.get(label);
    if (s) {
      s.n++;
      s.total += ms;
      s.max = Math.max(s.max, ms);
    } else this.spans.set(label, { n: 1, total: ms, max: ms });
  }

  count(label: string, n = 1): void {
    this.counts.set(label, (this.counts.get(label) ?? 0) + n);
  }

  measure<T>(label: string, fn: () => T): T {
    const t0 = performance.now();
    try {
      return fn();
    } finally {
      this.span(label, performance.now() - t0);
    }
  }

  async measureAsync<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      this.span(label, performance.now() - t0);
    }
  }

  flush(): void {
    const now = Date.now();
    const sec = Math.max(1, (now - this.since) / 1000);
    // 히스토그램 값은 나노초. 측정 간격(resolution)만큼은 기본으로 더해져 있다
    const lagMax = this.lag && this.lag.count ? this.lag.max / 1e6 : 0;
    if (this.log && (this.spans.size || this.counts.size || lagMax >= LAG_REPORT_MS)) {
      const parts = [
        ...[...this.spans].map(([k, s]) => `${k} ${s.n}회 합${Math.round(s.total)}ms 최대${Math.round(s.max)}ms`),
        ...[...this.counts].map(([k, n]) => `${k} ${n} (${(n / sec).toFixed(1)}/s)`),
      ];
      if (this.lag?.count) parts.push(`루프지연 p99 ${Math.round(this.lag.percentile(99) / 1e6)}ms 최대${Math.round(lagMax)}ms`);
      this.log(`[perf ${Math.round(sec)}s] ${parts.join(' | ')}`);
    }
    this.spans.clear();
    this.counts.clear();
    this.lag?.reset();
    this.since = now;
  }
}

export const perf = new PerfLog();
