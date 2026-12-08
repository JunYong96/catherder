import { describe, expect, it } from 'vitest';
import { PerfLog } from '../src/core/perf';

describe('성능 측정 로그', () => {
  it('구간은 횟수·합계·최대로, 카운터는 개수와 초당 값으로 한 줄에 남기고 비운다', () => {
    const lines: string[] = [];
    const p = new PerfLog();
    p.start((m) => lines.push(m), 60_000);
    p.span('parse', 10);
    p.span('parse', 30);
    p.count('terminal.data', 5);
    p.flush();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('parse 2회 합40ms 최대30ms');
    expect(lines[0]).toContain('terminal.data 5 (');
    p.flush(); // 기록이 없으면(루프 지연도 작으면) 남기지 않는다
    expect(lines).toHaveLength(1);
    p.stop();
  });

  it('start 전에는 남기지 않는다', () => {
    const p = new PerfLog();
    p.span('x', 1);
    expect(() => p.flush()).not.toThrow();
  });
});
