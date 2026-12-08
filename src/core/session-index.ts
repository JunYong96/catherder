import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { AgentId, ScanProgress } from '../shared/protocol';
import type { AgentAdapter, ParsedSession, SessionFileRef } from './agents/types';
import { perf } from './perf';

/** 스키마가 바뀌면 올린다. 버전이 다르면 캐시를 지우고 다시 스캔한다(마이그레이션 없음) */
const SCHEMA_VERSION = 1;
const PARSE_CONCURRENCY = 4;
const WATCH_DEBOUNCE_MS = 1500;
/** 이 크기 이상인 세션 파일은 같은 파일을 REPARSE_MIN_INTERVAL_MS보다 자주 다시 파싱하지 않는다. 작업 중인 세션은 기록이 계속 덧붙어 매번 파일 전체를 읽게 된다 */
const LARGE_FILE_BYTES = 1024 * 1024;
const REPARSE_MIN_INTERVAL_MS = 10_000;

/** 큰 파일의 직전 파싱 후 더 기다려야 하는 시간(ms). 0이면 바로 파싱한다 */
export function reparseWaitMs(size: number, lastParsedAt: number | undefined, now: number): number {
  if (size < LARGE_FILE_BYTES || lastParsedAt === undefined) return 0;
  return Math.max(0, lastParsedAt + REPARSE_MIN_INTERVAL_MS - now);
}

export interface IndexedSession extends ParsedSession {
  agent: AgentId;
  file: string;
  normCwd: string;
}

export interface SessionQuery {
  /** 정규화한 패키지 경로 목록 */
  cwds: string[];
  /** 정규화한 경로 접두어(구분자로 끝남). 주면 이 아래의 모든 경로도 포함하고, 검색어를 이 접두어 뒤 경로와도 비교한다 */
  cwdPrefix?: string;
  agents: AgentId[];
  text: string;
  /** 검색어가 패키지명·에이전트명과 일치할 때 함께 포함할 경로·에이전트 */
  alsoCwds: string[];
  alsoAgents: AgentId[];
}

type Row = {
  file: string; agent: AgentId; id: string; start_cwd: string; norm_cwd: string; branch: string | null;
  title: string; first_prompt: string; model: string | null; turns: number; last_activity: number;
};

/**
 * 세션 인덱스 캐시. SQLite는 Core만 연다(단일 쓰기 주체).
 * 언제든 지우고 다시 만들 수 있는 데이터다.
 */
export class SessionIndex {
  private db: Database.Database;
  private scanning = false;
  private rescanRequested = false;
  private progress: ScanProgress = { scanning: false, done: 0, total: 0, failedCount: 0 };
  private watchers: fs.FSWatcher[] = [];
  private pendingFiles = new Map<AgentAdapter, Set<string>>();
  private debounce?: NodeJS.Timeout;
  /** 큰 파일의 마지막 파싱 시각. 큰 파일만 담으므로 크기가 제한된다 */
  private parsedAt = new Map<string, number>();
  private retry?: NodeJS.Timeout;

  constructor(
    dbFile: string,
    private readonly adapters: AgentAdapter[],
    private readonly normalize: (p: string) => string,
    private readonly onChange: () => void,
    private readonly onProgress: (p: ScanProgress) => void,
    private readonly log: (msg: string) => void = () => {},
  ) {
    this.db = openDb(dbFile, log);
  }

  get scanProgress(): ScanProgress {
    return { ...this.progress };
  }

  /** 전체 스캔: mtime·size가 캐시와 같은 파일은 건너뛰고, 사라진 파일은 지운다 */
  async scan(): Promise<void> {
    if (this.scanning) {
      this.rescanRequested = true;
      return;
    }
    this.scanning = true;
    const started = performance.now();
    try {
      const known = new Map<string, { mtime: number; size: number }>();
      for (const r of this.db.prepare('SELECT file, mtime, size FROM sessions').all() as { file: string; mtime: number; size: number }[]) {
        known.set(r.file, { mtime: r.mtime, size: r.size });
      }
      const todo: [AgentAdapter, SessionFileRef][] = [];
      const seen = new Set<string>();
      for (const a of this.adapters) {
        for (const ref of await a.listSessionFiles()) {
          seen.add(ref.file);
          const k = known.get(ref.file);
          if (!k || k.mtime !== ref.mtimeMs || k.size !== ref.size) todo.push([a, ref]);
        }
      }
      const removed = [...known.keys()].filter((f) => !seen.has(f));
      const del = this.db.prepare('DELETE FROM sessions WHERE file = ?');
      this.db.transaction(() => removed.forEach((f) => del.run(f)))();
      removed.forEach((f) => this.parsedAt.delete(f));

      this.setProgress({ scanning: true, done: 0, total: todo.length });
      let changed = removed.length > 0;
      let next = 0;
      const worker = async () => {
        while (next < todo.length) {
          const [a, ref] = todo[next++];
          await this.parseOne(a, ref);
          changed = true;
          this.progress.done++;
          if (this.progress.done % 25 === 0) this.emitProgress();
        }
      };
      await Promise.all(Array.from({ length: PARSE_CONCURRENCY }, worker));
      this.log(`전체 스캔 완료 (파일 ${seen.size}개 중 ${todo.length}개 파싱, ${Math.round(performance.now() - started)}ms)`);
      if (changed) this.onChange();
    } finally {
      this.scanning = false;
      this.setProgress({ scanning: false });
      if (this.rescanRequested) {
        this.rescanRequested = false;
        void this.scan();
      }
    }
  }

  private async parseOne(a: AgentAdapter, ref: SessionFileRef): Promise<void> {
    const upsert = this.db.prepare(`INSERT OR REPLACE INTO sessions
      (file, agent, status, id, start_cwd, norm_cwd, branch, title, first_prompt, model, turns, last_activity, mtime, size)
      VALUES (@file, @agent, @status, @id, @start_cwd, @norm_cwd, @branch, @title, @first_prompt, @model, @turns, @last_activity, @mtime, @size)`);
    if (ref.size >= LARGE_FILE_BYTES) this.parsedAt.set(ref.file, Date.now());
    const base = { file: ref.file, agent: a.id, mtime: ref.mtimeMs, size: ref.size };
    const empty = { id: null, start_cwd: null, norm_cwd: null, branch: null, title: null, first_prompt: null, model: null, turns: 0, last_activity: ref.mtimeMs };
    try {
      const s = await perf.measureAsync('parse', () => a.parseSession(ref));
      if (!s) {
        upsert.run({ ...base, ...empty, status: 'empty' }); // 세션으로 볼 수 없는 파일. 다시 파싱하지 않도록 기록만 한다
        return;
      }
      upsert.run({
        ...base, status: 'ok', id: s.id, start_cwd: s.startCwd, norm_cwd: this.normalize(s.startCwd), branch: s.branch ?? null,
        title: s.title, first_prompt: s.firstPrompt, model: s.model ?? null, turns: s.turnCount, last_activity: s.lastActivityAt,
      });
    } catch (e) {
      // 세션 내용은 로그에 남기지 않는다. 오류 종류만 남긴다
      this.log(`세션 파일을 읽지 못함 (${(e as NodeJS.ErrnoException).code ?? 'ERROR'})`);
      upsert.run({ ...base, ...empty, status: 'failed' });
    }
  }

  /** 어댑터의 감시 폴더를 지켜보다가 바뀐 파일만 다시 파싱한다 */
  watch(): void {
    for (const a of this.adapters) {
      for (const root of a.watchRoots()) {
        try {
          const w = fs.watch(root, { recursive: true }, (_evt, name) => this.onFsEvent(a, root, name));
          w.on('error', () => w.close());
          this.watchers.push(w);
        } catch {
          // 폴더가 아직 없으면 감시하지 않는다. 수동 새로고침으로 갱신할 수 있다
        }
      }
    }
  }

  private onFsEvent(a: AgentAdapter, root: string, name: string | Buffer | null): void {
    const set = this.pendingFiles.get(a) ?? new Set<string>();
    this.pendingFiles.set(a, set);
    const rel = name?.toString();
    // 세션 파일(폴더 바로 아래 .jsonl)만 개별 처리하고, 알 수 없는 변경은 전체 스캔으로 돌린다
    if (rel && rel.endsWith('.jsonl') && rel.split(/[\\/]/).length === 2) set.add(path.join(root, rel));
    else if (!rel) set.add('*');
    else return;
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.flushPending(), WATCH_DEBOUNCE_MS);
  }

  private async flushPending(): Promise<void> {
    const pending = this.pendingFiles;
    this.pendingFiles = new Map();
    if ([...pending.values()].some((s) => s.has('*')) || this.scanning) return this.scan();
    let changed = false;
    let retryMs = 0;
    for (const [a, files] of pending) {
      for (const file of files) {
        let st: fs.Stats;
        try {
          st = await fs.promises.stat(file);
        } catch {
          this.parsedAt.delete(file);
          changed = this.db.prepare('DELETE FROM sessions WHERE file = ?').run(file).changes > 0 || changed;
          continue;
        }
        const row = this.db.prepare('SELECT mtime, size FROM sessions WHERE file = ?').get(file) as { mtime: number; size: number } | undefined;
        const ref = { file, mtimeMs: Math.floor(st.mtimeMs), size: st.size };
        if (row && row.mtime === ref.mtimeMs && row.size === ref.size) continue;
        const wait = reparseWaitMs(ref.size, this.parsedAt.get(file), Date.now());
        if (wait > 0) {
          // 너무 자주 바뀌는 큰 파일: 간격이 지난 뒤 한 번만 다시 파싱한다
          const set = this.pendingFiles.get(a) ?? new Set<string>();
          this.pendingFiles.set(a, set);
          set.add(file);
          retryMs = retryMs ? Math.min(retryMs, wait) : wait;
          continue;
        }
        await this.parseOne(a, ref);
        changed = true;
      }
    }
    if (retryMs) {
      clearTimeout(this.retry);
      this.retry = setTimeout(() => void this.flushPending(), retryMs);
    }
    if (changed) {
      this.setProgress({});
      this.onChange();
    }
  }

  /** 최근 활동순 목록. 검색은 LIKE(한글 2글자·단어 중간 검색 모두 정확, 스파이크 결과) */
  query(q: SessionQuery): IndexedSession[] {
    if ((!q.cwds.length && !q.cwdPrefix) || !q.agents.length) return [];
    const params: unknown[] = [];
    const inList = (vals: unknown[]) => {
      params.push(...vals);
      return vals.map(() => '?').join(',');
    };
    const esc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
    const cwdConds = q.cwds.length ? [`norm_cwd IN (${inList(q.cwds)})`] : [];
    if (q.cwdPrefix) {
      params.push(`${esc(q.cwdPrefix)}%`);
      cwdConds.push(`norm_cwd LIKE ? ESCAPE '\\'`);
    }
    let sql = `SELECT * FROM sessions WHERE status = 'ok' AND (${cwdConds.join(' OR ')}) AND agent IN (${inList(q.agents)})`;
    const text = q.text.trim();
    if (text) {
      const like = `%${esc(text)}%`;
      const ors = ['title', 'first_prompt', 'branch', 'model'].map((c) => {
        params.push(like);
        return `${c} LIKE ? ESCAPE '\\'`;
      });
      if (q.cwdPrefix) {
        params.push(q.cwdPrefix.length + 1, like);
        ors.push(`substr(norm_cwd, ?) LIKE ? ESCAPE '\\'`);
      }
      if (q.alsoCwds.length) ors.push(`norm_cwd IN (${inList(q.alsoCwds)})`);
      if (q.alsoAgents.length) ors.push(`agent IN (${inList(q.alsoAgents)})`);
      sql += ` AND (${ors.join(' OR ')})`;
    }
    sql += ' ORDER BY last_activity DESC';
    return (this.db.prepare(sql).all(...params) as Row[]).map(toSession);
  }

  findById(id: string): IndexedSession | undefined {
    const row = this.db.prepare(`SELECT * FROM sessions WHERE status = 'ok' AND id = ? ORDER BY last_activity DESC LIMIT 1`).get(id) as Row | undefined;
    return row && toSession(row);
  }

  close(): void {
    this.watchers.forEach((w) => w.close());
    clearTimeout(this.debounce);
    clearTimeout(this.retry);
    this.db.close();
  }

  private setProgress(p: Partial<ScanProgress>): void {
    Object.assign(this.progress, p);
    this.progress.failedCount = (this.db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE status = 'failed'`).get() as { n: number }).n;
    this.emitProgress();
  }

  private emitProgress(): void {
    this.onProgress({ ...this.progress });
  }
}

function toSession(r: Row): IndexedSession {
  return {
    agent: r.agent, file: r.file, normCwd: r.norm_cwd, id: r.id, startCwd: r.start_cwd, branch: r.branch ?? undefined,
    title: r.title, firstPrompt: r.first_prompt, model: r.model ?? undefined, turnCount: r.turns, lastActivityAt: r.last_activity,
  };
}

function openDb(file: string, log: (msg: string) => void): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tryOpen = () => {
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    const v = db.pragma('user_version', { simple: true }) as number;
    if (v !== SCHEMA_VERSION) {
      db.exec('DROP TABLE IF EXISTS sessions');
      db.exec(`CREATE TABLE sessions (
        file TEXT PRIMARY KEY, agent TEXT NOT NULL, status TEXT NOT NULL,
        id TEXT, start_cwd TEXT, norm_cwd TEXT, branch TEXT, title TEXT, first_prompt TEXT, model TEXT,
        turns INTEGER NOT NULL DEFAULT 0, last_activity INTEGER NOT NULL, mtime INTEGER NOT NULL, size INTEGER NOT NULL)`);
      db.exec('CREATE INDEX ix_sessions_cwd ON sessions (norm_cwd, last_activity DESC)');
      db.exec('CREATE INDEX ix_sessions_id ON sessions (id)');
      db.pragma(`user_version = ${SCHEMA_VERSION}`);
    }
    return db;
  };
  try {
    return tryOpen();
  } catch {
    // 손상된 캐시는 지우고 다시 만든다
    log('세션 인덱스 캐시가 손상되어 다시 만듭니다');
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    return tryOpen();
  }
}
