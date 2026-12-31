// 3차 기능 단위 테스트: 구독 사용량 조회(F6-1), 토큰 집계(F5-5), 이용 통계, 계정(F5-1)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readClaudeAccount } from '../src/core/agents/claude/account';
import { defaultClaudeHome, type ClaudeHome } from '../src/core/agents/claude/home';
import { ConfigStore } from '../src/core/config-store';
import { normalizeWinPath } from '../src/core/platform/win32';
import { METHOD_SCHEMAS } from '../src/core/rpc/validate';
import { AppStatsStore } from '../src/core/stats/app-stats';
import { scanClaudeTokens } from '../src/core/stats/claude-tokens';
import {
  ClaudeUsageMonitor, USAGE_MIN_GAP_MS, USAGE_URL, nextMonthlyReset, parseUsage, readAccessToken, readUsageCache,
} from '../src/core/usage/claude-usage';

const tmp = (p = 'ch3-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);

function makeHome(opts: { account?: object; cache?: object; creds?: object } = {}): ClaudeHome {
  const dir = tmp();
  const ch = defaultClaudeHome(dir, { CLAUDE_CONFIG_DIR: path.join(dir, '.claude-x') });
  fs.mkdirSync(ch.root, { recursive: true });
  const config: Record<string, unknown> = {};
  if (opts.account) config.oauthAccount = opts.account;
  if (opts.cache) config.cachedUsageUtilization = opts.cache;
  fs.writeFileSync(ch.configFile, JSON.stringify(config));
  if (opts.creds) fs.writeFileSync(ch.credentialsFile, JSON.stringify(opts.creds));
  return ch;
}

const SUBSCRIPTION = {
  five_hour: { utilization: 42.5, resets_at: '2026-11-30T15:00:00Z' },
  seven_day: { utilization: 71, resets_at: '2026-12-03T00:00:00Z' },
  seven_day_opus: null,
  extra_usage: { is_enabled: false },
};
const USAGE_BASED = {
  five_hour: null,
  seven_day: null,
  extra_usage: { is_enabled: true, monthly_limit: 50000, used_credits: 34481, utilization: 68.962, currency: 'USD', decimal_places: 2 },
  spend: { enabled: true, used: { amount_minor: 34481, currency: 'USD', exponent: 2 }, limit: { amount_minor: 50000, currency: 'USD', exponent: 2 }, percent: 69 },
};

describe('Claude 설정 폴더', () => {
  it('CLAUDE_CONFIG_DIR이 없으면 ~/.claude 와 ~/.claude.json', () => {
    const ch = defaultClaudeHome('/h', {});
    expect(ch.root).toBe(path.join('/h', '.claude'));
    expect(ch.configFile).toBe(path.join('/h', '.claude.json'));
    expect(ch.credentialsFile).toBe(path.join('/h', '.claude', '.credentials.json'));
  });
  it('CLAUDE_CONFIG_DIR이 있으면 모두 그 폴더 안', () => {
    const ch = defaultClaudeHome('/h', { CLAUDE_CONFIG_DIR: '/c' });
    expect(ch.configFile).toBe(path.join('/c', '.claude.json'));
    expect(ch.credentialsFile).toBe(path.join('/c', '.credentials.json'));
  });
});

describe('사용량 응답 해석 (F6-1)', () => {
  it('구독: 5시간·주간 창과 초기화 시각', () => {
    const p = parseUsage(SUBSCRIPTION, NOW)!;
    expect(p.windows).toEqual([
      { kind: 'five_hour', percent: 42.5, resetsAt: Date.parse('2026-11-30T15:00:00Z') },
      { kind: 'seven_day', percent: 71, resetsAt: Date.parse('2026-12-03T00:00:00Z') },
    ]);
    expect(p.credit).toBeUndefined();
  });
  it('사용량 기반 좌석: 월 크레딧(사용액/한도), 다음 달 1일 UTC 초기화', () => {
    const p = parseUsage(USAGE_BASED, NOW)!;
    expect(p.windows).toEqual([]);
    expect(p.credit).toMatchObject({ used: 344.81, limit: 500, currency: 'USD', resetsAt: Date.UTC(2026, 11, 1) });
    expect(p.credit!.percent).toBeCloseTo(68.962, 2);
  });
  it('spend가 없으면 extra_usage를 쓴다', () => {
    const { spend: _s, ...rest } = USAGE_BASED;
    expect(parseUsage(rest, NOW)!.credit).toMatchObject({ used: 344.81, limit: 500, percent: 68.962 });
  });
  it('사용량을 찾지 못하면 null', () => {
    expect(parseUsage({ five_hour: null, extra_usage: { is_enabled: false } }, NOW)).toBeNull();
    expect(parseUsage('x', NOW)).toBeNull();
  });
  it('월 초기화 시각은 연도를 넘긴다', () => {
    expect(nextMonthlyReset(Date.UTC(2026, 11, 31, 23))).toBe(Date.UTC(2027, 0, 1));
  });
});

describe('Claude Code 사용량 캐시와 로그인 토큰', () => {
  it('같은 계정의 캐시만 쓴다', () => {
    const cache = { fetchedAtMs: NOW - 60_000, accountUuid: 'A', utilization: USAGE_BASED };
    expect(readUsageCache(makeHome({ account: { accountUuid: 'A' }, cache }))).toMatchObject({ source: 'cache', fetchedAt: NOW - 60_000 });
    expect(readUsageCache(makeHome({ account: { accountUuid: 'B' }, cache }))).toBeUndefined();
  });
  it('토큰: 없음 / 만료 / 정상', () => {
    expect(readAccessToken(makeHome(), NOW)).toEqual({ problem: 'noLogin' });
    expect(readAccessToken(makeHome({ creds: { claudeAiOauth: { accessToken: 't', expiresAt: NOW - 1 } } }), NOW)).toEqual({ problem: 'expired' });
    expect(readAccessToken(makeHome({ creds: { claudeAiOauth: { accessToken: 't', expiresAt: NOW + 1 } } }), NOW)).toEqual({ token: 't' });
  });
});

describe('사용량 조회 주기와 실패 처리', () => {
  const creds = { claudeAiOauth: { accessToken: 'tok', expiresAt: NOW + 3_600_000 } };
  const setup = (fetchImpl: () => Promise<Response>, opts: { serverQuery?: boolean; home?: ClaudeHome } = {}) => {
    let now = NOW;
    const fetchMock = vi.fn(fetchImpl);
    const m = new ClaudeUsageMonitor(opts.home ?? makeHome({ creds }), {
      fetch: fetchMock as unknown as typeof fetch,
      now: () => now,
      serverQuery: () => opts.serverQuery ?? true,
      onChange: () => {},
      log: () => {},
    });
    return { m, fetchMock, advance: (ms: number) => (now += ms) };
  };
  const ok = (body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

  it('성공: 서버 값, 대표 사용률은 가장 높은 한도 창', async () => {
    const { m, fetchMock } = setup(ok(SUBSCRIPTION));
    const u = await m.refresh();
    expect(u).toMatchObject({ source: 'server', fetchedAt: NOW, percent: 71, checking: false });
    expect(u.problem).toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(USAGE_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
  it('직전 조회 후 1분 안에는 다시 조회하지 않는다', async () => {
    const { m, fetchMock, advance } = setup(ok(USAGE_BASED));
    await m.refresh();
    advance(USAGE_MIN_GAP_MS - 1);
    await m.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    advance(1);
    await m.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('429면 다음 주기(5분)까지 쉬고, 마지막 값은 유지한다', async () => {
    let status = 200;
    const { m, fetchMock, advance } = setup(() => Promise.resolve(new Response(JSON.stringify(USAGE_BASED), { status })));
    await m.refresh();
    status = 429;
    advance(USAGE_MIN_GAP_MS);
    const u = await m.refresh();
    expect(u).toMatchObject({ problem: 'rateLimited', fetchedAt: NOW, percent: 68.962 });
    advance(USAGE_MIN_GAP_MS * 2);
    await m.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('인증 거부·네트워크 오류·형식 변경', async () => {
    expect((await setup(() => Promise.resolve(new Response('', { status: 401 }))).m.refresh()).problem).toBe('rejected');
    expect((await setup(() => Promise.reject(new TypeError('fetch failed'))).m.refresh()).problem).toBe('network');
    expect((await setup(ok({ nothing: true })).m.refresh()).problem).toBe('format');
  });
  it('요청에 제한 시간을 걸고, 시간이 지나면 연결 실패로 표시하고 조회 중을 푼다', async () => {
    const { m, fetchMock } = setup(() => Promise.reject(new DOMException('timed out', 'TimeoutError')));
    const u = await m.refresh();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(u).toMatchObject({ problem: 'network', checking: false });
  });
  it('서버 조회를 끄거나 토큰이 만료되면 요청하지 않고 Claude Code 캐시를 보여준다', async () => {
    const cache = { fetchedAtMs: NOW - 3_600_000, accountUuid: 'A', utilization: USAGE_BASED };
    const off = setup(ok(USAGE_BASED), { serverQuery: false, home: makeHome({ account: { accountUuid: 'A' }, cache, creds }) });
    expect(await off.m.refresh()).toMatchObject({ problem: 'off', source: 'cache', fetchedAt: NOW - 3_600_000 });
    expect(off.fetchMock).not.toHaveBeenCalled();
    const expired = setup(ok(USAGE_BASED), { home: makeHome({ creds: { claudeAiOauth: { accessToken: 't', expiresAt: NOW - 1 } } }) });
    expect((await expired.m.refresh()).problem).toBe('expired');
    expect(expired.fetchMock).not.toHaveBeenCalled();
  });
});

describe('토큰 집계 (F5-5)', () => {
  const S1 = '11111111-1111-1111-1111-111111111111';
  const S2 = '22222222-2222-2222-2222-222222222222';
  const line = (id: string | undefined, model: string, out: number) =>
    JSON.stringify({ type: 'assistant', message: { id, model, usage: { input_tokens: 1, output_tokens: out, cache_creation_input_tokens: 10, cache_read_input_tokens: 100 } } });

  it('같은 메시지는 모든 파일을 통틀어 한 번만, 하위 에이전트는 합계에 넣고 몫을 따로 센다', async () => {
    const root = tmp('ch3p-');
    const proj = path.join(root, 'C--work');
    fs.mkdirSync(path.join(proj, S1, 'subagents'), { recursive: true });
    // 세션 1: m1이 두 줄(스트리밍 조각), m2
    fs.writeFileSync(path.join(proj, `${S1}.jsonl`), [line('m1', 'opus', 5), line('m1', 'opus', 5), line('m2', 'opus', 7), JSON.stringify({ type: 'user', message: { content: 'x' } })].join('\n'));
    // 세션 2: 재개로 m2가 다시 나옴 + m3, 가짜 모델은 제외
    fs.writeFileSync(path.join(proj, `${S2}.jsonl`), [line('m2', 'opus', 7), line('m3', 'sonnet', 20), line('s', '<synthetic>', 999)].join('\n'));
    // 하위 에이전트 기록
    fs.writeFileSync(path.join(proj, S1, 'subagents', 'agent-a1.jsonl'), [line('m4', 'haiku', 50), line('m4', 'haiku', 50)].join('\n'));
    fs.writeFileSync(path.join(proj, S1, 'subagents', 'agent-a1.meta.json'), '{}');
    // 세션이 아닌 파일
    fs.writeFileSync(path.join(proj, 'notes.jsonl'), line('z', 'opus', 1000));

    const r = await scanClaudeTokens(root, (id) => (id === S1 ? 3 : 2));
    expect(r.tokens).toEqual({ input: 4, output: 82, cacheWrite: 40, cacheRead: 400 });
    expect(r.subagent).toEqual({ input: 1, output: 50, cacheWrite: 10, cacheRead: 100 });
    expect(r).toMatchObject({ sessions: 2, turns: 5, subagentRuns: 1 });
    expect(r.models).toEqual(['opus', 'haiku', 'sonnet']);
  });
  it('기록 폴더가 없으면 0', async () => {
    const r = await scanClaudeTokens(path.join(tmp(), 'none'), () => 0);
    expect(r).toMatchObject({ sessions: 0, turns: 0, subagentRuns: 0, models: [], tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } });
  });
});

describe('CatHerder 이용 통계', () => {
  it('같은 에이전트는 한 번만 세고, 작업 시간은 상한을 둔다. 다시 열어도 남는다', () => {
    const dir = tmp();
    const s = new AppStatsStore(dir, NOW);
    expect(s.noteRunning(10, 'a')).toBe(true);
    expect(s.noteRunning(10, 'a')).toBe(false);
    expect(s.noteRunning(11, 'a')).toBe(true);
    s.addWork(2000, 2);
    s.addWork(600_000, 1); // 절전 등으로 멈췄던 구간은 10초만 센다
    s.setTokens(NOW, []);
    s.flush();
    expect(new AppStatsStore(dir).app).toEqual({ since: NOW, agentsStarted: 2, workMs: 14_000 });
    expect(new AppStatsStore(dir).tokens).toEqual({ scannedAt: NOW, providers: [] });
  });
});

describe('계정 (F5-1, 읽기 전용)', () => {
  it('oauthAccount의 신원 정보만 읽는다', () => {
    const ch = makeHome({ account: { emailAddress: 'a@b.c', displayName: 'A', organizationName: 'Org', organizationType: 'claude_enterprise', seatTier: 'enterprise_usage_based', accountUuid: 'u' } });
    expect(readClaudeAccount(ch)).toEqual({
      agent: 'claude', configDir: ch.root, email: 'a@b.c', name: 'A', organization: 'Org', organizationType: 'claude_enterprise', seatTier: 'enterprise_usage_based', rateLimitTier: undefined,
    });
  });
  it('로그인 기록이 없으면 폴더만', () => {
    const ch = makeHome();
    expect(readClaudeAccount(ch)).toEqual({ agent: 'claude', configDir: ch.root });
  });
});

describe('3차 설정', () => {
  it('기본값: 서버 조회 켜짐, 토큰 추적 꺼짐. 잘못된 값은 거부', () => {
    const s = new ConfigStore(tmp(), normalizeWinPath);
    expect(s.settings).toMatchObject({ usage: { serverQuery: true }, tokenTracking: { claude: false, codex: false, gemini: false } });
    expect(s.updateSettings({ usage: { serverQuery: false }, tokenTracking: { claude: true } })).toMatchObject({ usage: { serverQuery: false }, tokenTracking: { claude: true, codex: false } });
    const check = (patch: unknown) => () => METHOD_SCHEMAS['settings.set']({ patch }, 'params');
    expect(check({ usage: { serverQuery: 'yes' } })).toThrow();
    expect(check({ tokenTracking: { claude: 1 } })).toThrow();
    expect(check({ tokenTracking: { claude: true } })).not.toThrow();
  });
  it('워크스페이스 경로: 기본은 비어 있고, 앞뒤 공백을 지워 저장한다. 문자열이 아니면 거부', () => {
    const s = new ConfigStore(tmp(), normalizeWinPath);
    expect(s.settings.workspacePath).toBe('');
    expect(s.updateSettings({ workspacePath: '  C:\\work  ' }).workspacePath).toBe('C:\\work');
    const check = (patch: unknown) => () => METHOD_SCHEMAS['settings.set']({ patch }, 'params');
    expect(check({ workspacePath: 1 })).toThrow();
    expect(() => METHOD_SCHEMAS['workspace.list']({ query: '' }, 'params')).not.toThrow();
  });
  it('패키지 새 세션 요청: 알려진 에이전트만 받는다', () => {
    const check = (p: unknown) => () => METHOD_SCHEMAS['terminal.startSession'](p, 'params');
    expect(check({ packageId: 'p1', agent: 'claude', cols: 80, rows: 24 })).not.toThrow();
    expect(check({ packageId: 'p1', agent: 'bash', cols: 80, rows: 24 })).toThrow();
    expect(check({ packageId: 'p1', cols: 80, rows: 24 })).toThrow();
  });
});

describe('macOS 키체인 로그인 정보', () => {
  const secret = JSON.stringify({ claudeAiOauth: { accessToken: 'from-keychain', expiresAt: NOW + 1 } });

  it('항목 이름: 기본 폴더는 접미사 없음, CLAUDE_CONFIG_DIR은 경로 해시가 붙는다', () => {
    expect(defaultClaudeHome('/h', {}).keychainService).toBe('Claude Code-credentials');
    expect(defaultClaudeHome('/h', { CLAUDE_CONFIG_DIR: '/c' }).keychainService).toMatch(/^Claude Code-credentials-[0-9a-f]{8}$/);
  });
  it('키체인 값이 있으면 파일 대신 그 토큰을 쓰고, 없으면 파일을 읽는다', () => {
    const ch = makeHome({ creds: { claudeAiOauth: { accessToken: 'from-file' } } });
    expect(readAccessToken(ch, NOW, secret)).toEqual({ token: 'from-keychain' });
    expect(readAccessToken(ch, NOW, undefined)).toEqual({ token: 'from-file' });
  });
});
