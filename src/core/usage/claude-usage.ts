import fs from 'node:fs';
import type { AgentUsage, UsageCredit, UsageProblem, UsageWindow, UsageWindowKind } from '../../shared/protocol';
import { readClaudeAccountUuid, readClaudeConfig } from '../agents/claude/account';
import type { ClaudeHome } from '../agents/claude/home';

/**
 * Claude 구독 사용량 (F6-1, 미결 13 결정: 직접 조회 + Claude Code 캐시 대체).
 * 근거: planning/02-tech-verification.md 7.1·7.5 (claude-monitoring의 실사용 경험 포함)
 * - 비공개 API다. 모델을 호출하지 않으므로 토큰 비용은 없다.
 * - 토큰은 읽기만 하고 메모리에만 둔다. 저장·기록·갱신하지 않는다(갱신하면 Claude Code 로그인이 깨질 수 있음).
 * - 요청 제한이 촘촘하고 같은 계정의 Claude Code·다른 도구와 한도를 나눠 쓴다 → 5분 주기, 직전 조회 후 1분 안에는 조회하지 않음.
 */
export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
export const USAGE_POLL_MS = 5 * 60_000;
export const USAGE_MIN_GAP_MS = 60_000;
const TIMEOUT_MS = 15_000;
const WINDOW_KINDS: UsageWindowKind[] = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'];

interface Snapshot {
  fetchedAt: number;
  source: 'server' | 'cache';
  windows: UsageWindow[];
  credit?: UsageCredit;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const pct = (v: number) => Math.min(100, Math.max(0, v));

/** 월 크레딧 초기화: 매월 1일 UTC 00:00 (서버 응답에 주기 정보가 없다, 7.5) */
export function nextMonthlyReset(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function money(v: unknown): { amount: number; currency?: string } | undefined {
  if (!isObj(v)) return undefined;
  const minor = num(v.amount_minor);
  if (minor === undefined) return undefined;
  return { amount: minor / 10 ** (num(v.exponent) ?? 2), currency: typeof v.currency === 'string' ? v.currency : undefined };
}

function parseCredit(o: Obj, now: number): UsageCredit | undefined {
  const s = o.spend;
  if (isObj(s) && s.enabled !== false) {
    const used = money(s.used);
    const limit = money(s.limit);
    if (used && limit && limit.amount > 0) {
      return { used: used.amount, limit: limit.amount, currency: used.currency ?? limit.currency ?? 'USD', percent: pct((used.amount / limit.amount) * 100), resetsAt: nextMonthlyReset(now) };
    }
  }
  const e = o.extra_usage;
  if (isObj(e) && e.is_enabled !== false) {
    const scale = 10 ** (num(e.decimal_places) ?? 2);
    const used = num(e.used_credits);
    const limit = num(e.monthly_limit);
    if (used !== undefined && limit !== undefined && limit > 0) {
      return {
        used: used / scale, limit: limit / scale, currency: typeof e.currency === 'string' ? e.currency : 'USD',
        percent: pct(num(e.utilization) ?? (used / limit) * 100), resetsAt: nextMonthlyReset(now),
      };
    }
  }
  return undefined;
}

/** 서버 응답(또는 Claude Code 캐시의 utilization)을 해석한다. 사용량을 하나도 찾지 못하면 null */
export function parseUsage(body: unknown, now: number): Pick<Snapshot, 'windows' | 'credit'> | null {
  if (!isObj(body)) return null;
  const windows: UsageWindow[] = [];
  for (const kind of WINDOW_KINDS) {
    const w = body[kind];
    const p = isObj(w) ? num(w.utilization) : undefined;
    if (p === undefined) continue;
    const r = typeof (w as Obj).resets_at === 'string' ? Date.parse((w as Obj).resets_at as string) : NaN;
    windows.push(Number.isFinite(r) ? { kind, percent: pct(p), resetsAt: r } : { kind, percent: pct(p) });
  }
  const credit = parseCredit(body, now);
  if (!windows.length && !credit) return null;
  return credit ? { windows, credit } : { windows };
}

/** Claude Code가 저장해 둔 마지막 조회 결과. 지금 로그인한 계정의 것만 쓴다 */
export function readUsageCache(ch: ClaudeHome): Snapshot | undefined {
  const config = readClaudeConfig(ch);
  const c = config?.cachedUsageUtilization;
  if (!isObj(c)) return undefined;
  const at = num(c.fetchedAtMs);
  const uuid = readClaudeAccountUuid(config);
  if (at === undefined || (typeof c.accountUuid === 'string' && uuid && c.accountUuid !== uuid)) return undefined;
  const p = parseUsage(c.utilization, at);
  return p ? { ...p, fetchedAt: at, source: 'cache' } : undefined;
}

/** 로그인 토큰. 값은 호출한 곳에서 요청 한 번에만 쓴다. secret(키체인 값)이 있으면 파일 대신 그것을 해석한다 */
export function readAccessToken(ch: ClaudeHome, now: number, secret?: string): { token: string } | { problem: 'noLogin' | 'expired' } {
  let o: unknown;
  try {
    o = JSON.parse(secret ?? fs.readFileSync(ch.credentialsFile, 'utf8'));
  } catch {
    return { problem: 'noLogin' };
  }
  const a = isObj(o) ? o.claudeAiOauth : undefined;
  if (!isObj(a) || typeof a.accessToken !== 'string' || !a.accessToken) return { problem: 'noLogin' };
  const exp = num(a.expiresAt);
  if (exp !== undefined && exp <= now) return { problem: 'expired' };
  return { token: a.accessToken };
}

export interface UsageDeps {
  fetch: typeof fetch;
  now: () => number;
  /** 설정의 '서버에서 사용량 조회' */
  serverQuery: () => boolean;
  onChange: (u: AgentUsage) => void;
  log: (msg: string) => void;
  /** 로그인 정보를 키체인에 두는 OS(macOS)에서만 준다 */
  readSecret?: (service: string) => Promise<string | undefined>;
}

export class ClaudeUsageMonitor {
  private server?: Snapshot;
  private problem?: UsageProblem;
  private checking = false;
  private lastAttempt = Number.NEGATIVE_INFINITY;
  private blockedUntil = 0;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly ch: ClaudeHome,
    private readonly d: UsageDeps,
  ) {}

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), USAGE_POLL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** 직접 조회 값과 Claude Code 캐시 중 더 최근 것을 보여준다 */
  view(): AgentUsage {
    const cache = readUsageCache(this.ch);
    const snap = [this.server, cache].filter((s): s is Snapshot => !!s).sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
    const base: AgentUsage = { agent: 'claude', windows: [], checking: this.checking, problem: this.problem };
    if (!snap) return base;
    const percent = snap.windows.length ? Math.max(...snap.windows.map((w) => w.percent)) : snap.credit?.percent;
    return { ...base, fetchedAt: snap.fetchedAt, source: snap.source, windows: snap.windows, credit: snap.credit, percent };
  }

  async refresh(): Promise<AgentUsage> {
    const now = this.d.now();
    if (!this.d.serverQuery()) {
      this.problem = 'off';
      return this.emit();
    }
    if (this.checking || now - this.lastAttempt < USAGE_MIN_GAP_MS || now < this.blockedUntil) return this.view();
    this.lastAttempt = now;
    const secret = this.d.readSecret ? await this.d.readSecret(this.ch.keychainService) : undefined;
    const tok = readAccessToken(this.ch, now, secret);
    if ('problem' in tok) {
      this.problem = tok.problem;
      return this.emit();
    }
    this.checking = true;
    this.emit();
    try {
      const res = await this.d.fetch(USAGE_URL, {
        headers: {
          Authorization: `Bearer ${tok.token}`,
          'anthropic-beta': 'oauth-2025-04-20',
          'anthropic-version': '2023-06-01',
          'User-Agent': 'CatHerder',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 429) {
        // retry-after는 0으로 오는 경우가 있어 믿지 않고 다음 주기까지 쉰다(7.5)
        this.problem = 'rateLimited';
        this.blockedUntil = now + USAGE_POLL_MS;
      } else if (res.status === 401 || res.status === 403) {
        this.problem = 'rejected';
      } else if (!res.ok) {
        this.problem = 'network';
      } else {
        const p = parseUsage(await res.json(), now);
        if (p) {
          this.server = { ...p, fetchedAt: now, source: 'server' };
          this.problem = undefined;
        } else {
          this.problem = 'format';
        }
      }
      if (this.problem) this.d.log(`사용량 조회 실패 (HTTP ${res.status})`);
    } catch (e) {
      this.problem = 'network';
      this.d.log(`사용량 조회 실패 (${(e as Error).name})`);
    } finally {
      this.checking = false;
    }
    return this.emit();
  }

  private emit(): AgentUsage {
    const v = this.view();
    this.d.onChange(v);
    return v;
  }
}
