import fs from 'node:fs';
import path from 'node:path';
import type { AppStats, ProviderTokens } from '../../shared/protocol';

interface StatsFile {
  version: 1;
  app: AppStats;
  /** 마지막 토큰 스캔 결과. 다음 실행에도 '마지막 스캔' 값을 보여주려고 남긴다 */
  tokens?: { scannedAt: number; providers: ProviderTokens[] };
}

/** 한 번에 더할 작업 시간의 상한. 절전 등으로 상태 확인이 오래 멈췄던 구간은 세지 않는다 */
const MAX_STEP_MS = 10_000;
const SAVE_DELAY_MS = 10_000;

/**
 * CatHerder 이용 통계 (F5-5 통계 카드, 미결 17).
 * - 시작된 에이전트: 앱 탭에서 실행이 확인된 에이전트(프로세스·세션 쌍) 수. 재개와 탭에서 직접 실행한 것 모두 센다.
 * - 작업 시간: 앱 탭의 에이전트가 '작업 중'이었던 시간의 합(에이전트별로 더한다).
 * - 추적 시작일: 이 파일을 처음 만든 시각.
 */
export class AppStatsStore {
  private data: StatsFile;
  private readonly file: string;
  private readonly seen = new Set<string>();
  private saveTimer?: NodeJS.Timeout;

  constructor(dir: string, now = Date.now()) {
    this.file = path.join(dir, 'stats.json');
    this.data = this.load(now);
  }

  private load(now: number): StatsFile {
    try {
      const o = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StatsFile>;
      const a = o.app;
      if (a && typeof a.since === 'number' && typeof a.agentsStarted === 'number' && typeof a.workMs === 'number') {
        return { version: 1, app: { since: a.since, agentsStarted: a.agentsStarted, workMs: a.workMs }, tokens: o.tokens };
      }
    } catch {
      // 첫 실행이거나 손상된 파일: 새로 시작한다
    }
    const fresh: StatsFile = { version: 1, app: { since: now, agentsStarted: 0, workMs: 0 } };
    this.data = fresh;
    this.save();
    return fresh;
  }

  get app(): AppStats {
    return { ...this.data.app };
  }

  get tokens(): StatsFile['tokens'] {
    return this.data.tokens;
  }

  /** 앱 탭에서 실행 중인 에이전트. 처음 보는 것이면 true(시작된 에이전트로 센다) */
  noteRunning(pid: number, sessionId: string): boolean {
    const key = `${pid}:${sessionId}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.data.app.agentsStarted++;
    this.saveSoon();
    return true;
  }

  addWork(ms: number, busyCount: number): void {
    if (busyCount <= 0 || ms <= 0) return;
    this.data.app.workMs += Math.min(ms, MAX_STEP_MS) * busyCount;
    this.saveSoon();
  }

  setTokens(scannedAt: number, providers: ProviderTokens[]): void {
    this.data.tokens = { scannedAt, providers };
    this.save();
  }

  /** 앱 종료 시 남은 값을 쓴다 */
  flush(): void {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.save();
  }

  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.save();
    }, SAVE_DELAY_MS);
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch {
      // 통계는 부가 기능이라 저장 실패로 앱을 멈추지 않는다
    }
  }
}
