import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_NAMES, PROTOCOL_VERSION, UUID_RE,
  type AgentId, type AgentInfo, type EventName, type Events, type Methods, type MethodName, type Notifies, type NotifyName,
  type DeleteTargetResult, type ResumeResult, type SessionListResult, type SessionView, type ShellOption, type StatsView, type TerminalInfo,
  type SessionSummary, type StartSessionResult, type WorkspaceGroup, type WorkspaceListResult,
} from '../shared/protocol';
import { readClaudeAccount } from './agents/claude/account';
import { defaultClaudeHome, type ClaudeHome } from './agents/claude/home';
import { readKeychainSecret } from './agents/claude/keychain';
import type { AgentAdapter, LiveSession } from './agents/types';
import { isPidAlive } from './agents/claude/adapter';
import { attentionKind } from './attention';
import { ConfigStore } from './config-store';
import { dirCache } from './dir-cache';
import { perf } from './perf';
import type { Platform } from './platform';
import type { RpcHandler } from './rpc/server';
import { SessionIndex, type IndexedSession } from './session-index';
import { AppStatsStore } from './stats/app-stats';
import { scanClaudeTokens } from './stats/claude-tokens';
import { buildCommandLine } from './terminal/command-line';
import { sanitizeEnv } from './terminal/env';
import { PtyManager, type PtyHandle } from './terminal/pty-manager';
import { ClaudeUsageMonitor } from './usage/claude-usage';

const STATUS_INTERVAL_MS = 2000;
/** 상태 폴링이 이보다 오래 걸리면 측정 로그에 남긴다 */
const SLOW_POLL_MS = 50;
/** 부모 프로세스를 거슬러 올라가는 최대 단계 (claude.cmd → cmd → node 같은 래퍼를 고려) */
const ANCESTRY_DEPTH = 10;

export interface CoreOptions {
  userDataDir: string;
  platform: Platform;
  adapters: AgentAdapter[];
  emit: <E extends EventName>(name: E, payload: Events[E]) => void;
  log: (msg: string) => void;
  /** Claude 설정 폴더(= 계정). 3차는 하나만 쓴다 */
  claudeHome?: ClaudeHome;
}

interface Term {
  handle: PtyHandle;
  shellName: string;
  /** 탭을 연 폴더. 터미널 안에서 cd 해도 바뀌지 않는다 */
  cwd: string;
  title: string;
  /** 세션 재개로 연 탭이면 그 세션 */
  resumeSessionId?: string;
  resumeAgent?: AgentId;
  /** 재개한 에이전트가 아직 이 탭에서 실행 중일 것으로 보는지. 실행이 확인된 뒤 사라지면 false */
  expectLive: boolean;
  seenLive: boolean;
  agentRunning: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

export class CoreService implements RpcHandler {
  private readonly config: ConfigStore;
  private readonly index: SessionIndex;
  private readonly ptys: PtyManager;
  private readonly terms = new Map<number, Term>();
  private readonly platform: Platform;
  private readonly adapters: AgentAdapter[];
  private env: Record<string, string> = {};
  private live: (LiveSession & { agent: AgentId })[] = [];
  /** 앱 탭에서 실행 중인 세션의 직전 상태 (알림 판정용) */
  private prevStatus = new Map<string, LiveSession['status']>();
  private working = 0;
  private liveAvailable = new Map<AgentId, boolean>();
  /** 에이전트 pid → 그 에이전트를 띄운 앱 터미널 ID. null=앱 밖, 없음=아직 판정 전 */
  private pidOwner = new Map<number, number | null>();
  private ancestryBusy = false;
  private statusSig = '';
  private statusTimer?: NodeJS.Timeout;
  private lastPollAt = 0;
  private readonly claudeHome: ClaudeHome;
  private readonly stats: AppStatsStore;
  private readonly usage: ClaudeUsageMonitor;
  private tokenScanning = false;

  constructor(private readonly o: CoreOptions) {
    this.platform = o.platform;
    this.adapters = o.adapters;
    this.config = new ConfigStore(o.userDataDir, (p) => this.platform.normalizePath(p), o.log);
    this.claudeHome = o.claudeHome ?? defaultClaudeHome();
    this.stats = new AppStatsStore(o.userDataDir);
    this.usage = new ClaudeUsageMonitor(this.claudeHome, {
      fetch: (...a) => fetch(...a),
      now: Date.now,
      serverQuery: () => this.config.settings.usage.serverQuery,
      onChange: (u) => o.emit('usage.changed', [u]),
      log: o.log,
      readSecret: this.platform.id === 'darwin' ? readKeychainSecret : undefined,
    });
    this.index = new SessionIndex(
      path.join(o.userDataDir, 'index.db'),
      o.adapters,
      (p) => this.platform.normalizePath(p),
      () => o.emit('sessions.changed', {}),
      (p) => o.emit('scan.progress', p),
      o.log,
    );
    this.ptys = new PtyManager(
      (id, data) => {
        perf.count('terminal.data');
        perf.count('terminal.chars', data.length);
        o.emit('terminal.data', { id, data });
      },
      (id, code) => this.onPtyExit(id, code),
    );
  }

  async start(): Promise<void> {
    perf.start(this.o.log);
    this.env = sanitizeEnv(await this.platform.loginEnv());
    this.index.watch();
    void this.index.scan();
    void this.pollStatus();
    this.statusTimer = setInterval(() => void this.pollStatus(), STATUS_INTERVAL_MS);
    this.usage.start();
  }

  dispose(): void {
    clearInterval(this.statusTimer);
    this.usage.stop();
    this.stats.flush();
    this.ptys.killAll();
    this.index.close();
    perf.stop();
  }

  // ---- RPC ----

  request(method: MethodName, params: unknown): unknown {
    const p = params as never;
    switch (method) {
      case 'app.hello':
        return { version: PROTOCOL_VERSION, platform: this.platform.id };
      case 'app.shutdown':
        this.ptys.killAll();
        this.stats.flush();
        return null;
      case 'packages.list':
        return this.config.listPackages();
      case 'packages.add':
        return this.addPackage(p);
      case 'packages.remove':
        this.config.removePackage((p as Methods['packages.remove']['params']).id);
        this.emitPackages();
        return null;
      case 'sessions.list':
        return perf.measure('sessions.list', () => this.listSessions((p as Methods['sessions.list']['params']).query));
      case 'workspace.list':
        return perf.measure('workspace.list', () => this.listWorkspace((p as Methods['workspace.list']['params']).query));
      case 'sessions.refresh':
        dirCache.clear();
        void this.index.scan();
        this.emitPackages();
        return null;
      case 'sessions.get':
        return this.getSession((p as Methods['sessions.get']['params']).id);
      case 'sessions.deleteTarget':
        return this.deleteTarget((p as Methods['sessions.deleteTarget']['params']).id);
      case 'status.summary':
        return { working: this.working };
      case 'terminal.open':
        return this.openTerminal(p);
      case 'terminal.startSession':
        return this.startSession(p);
      case 'terminal.resume':
        return this.resume(p);
      case 'terminal.close': {
        const { id, graceful } = p as Methods['terminal.close']['params'];
        return this.closeTerminal(id, graceful).then(() => null);
      }
      case 'terminal.list':
        return [...this.terms.keys()].map((id) => this.termInfo(id));
      case 'settings.get':
        return this.config.settings;
      case 'settings.set': {
        const prev = this.config.settings;
        const s = this.config.updateSettings((p as Methods['settings.set']['params']).patch);
        this.o.emit('settings.changed', s);
        if (JSON.stringify(s.agentVisible) !== JSON.stringify(prev.agentVisible) || s.workspacePath !== prev.workspacePath) {
          this.o.emit('sessions.changed', {});
          this.updateSummary();
        }
        if (s.usage.serverQuery !== prev.usage.serverQuery) void this.usage.refresh();
        const turnedOn = this.adapters.some((a) => s.tokenTracking[a.id] && !prev.tokenTracking[a.id]);
        if (turnedOn) void this.scanTokens();
        else if (JSON.stringify(s.tokenTracking) !== JSON.stringify(prev.tokenTracking)) this.o.emit('stats.changed', this.statsView());
        return s;
      }
      case 'agents.list':
        return this.listAgents();
      case 'shells.list':
        return this.platform.listShells();
      case 'usage.get':
        return [this.usage.view()];
      case 'usage.refresh':
        return this.usage.refresh().then((u) => [u]);
      case 'accounts.list':
        return [readClaudeAccount(this.claudeHome)];
      case 'stats.get':
        return this.statsView();
      case 'stats.scan':
        void this.scanTokens();
        return null;
    }
  }

  notify(method: NotifyName, params: unknown): void {
    if (method === 'terminal.write') {
      const { id, data } = params as Notifies['terminal.write'];
      this.ptys.write(id, data);
    } else if (method === 'terminal.resize') {
      const { id, cols, rows } = params as Notifies['terminal.resize'];
      this.ptys.resize(id, cols, rows);
    } else if (method === 'terminal.ack') {
      perf.count('terminal.ack');
      const { id, chars } = params as Notifies['terminal.ack'];
      this.ptys.ack(id, chars);
    }
  }

  // ---- 패키지 ----

  private addPackage({ path: p }: Methods['packages.add']['params']) {
    const r = this.config.addPackage(p);
    if (r.ok) this.emitPackages();
    return r;
  }

  private emitPackages(): void {
    this.o.emit('packages.changed', this.config.listPackages());
    this.o.emit('sessions.changed', {});
  }

  // ---- 세션 목록 ----

  private listSessions(query: string): SessionListResult {
    const pkgs = this.config.listPackages();
    const keys = this.config.packageKeys();
    const visible = this.config.settings.agentVisible;
    const agents = this.adapters.map((a) => a.id).filter((id) => visible[id]);
    const q = query.trim().toLowerCase();
    const rows = this.index.query({
      cwds: [...keys.keys()],
      agents,
      text: query,
      alsoCwds: q ? pkgs.filter((p) => p.displayName.toLowerCase().includes(q)).map((p) => this.platform.normalizePath(p.path)) : [],
      alsoAgents: q ? agents.filter((a) => AGENT_NAMES[a].toLowerCase().includes(q)) : [],
    });
    const progress = this.index.scanProgress;
    return {
      sessions: rows.map((r) => this.toSummary(r, keys.get(r.normCwd)!)),
      scanning: progress.scanning,
      failedCount: progress.failedCount,
    };
  }

  /** 우측 워크스페이스 목록: 워크스페이스 경로와 그 아래에서 시작한 세션을 시작 폴더별로 묶는다 */
  private listWorkspace(query: string): WorkspaceListResult {
    const root = this.config.settings.workspacePath;
    const progress = this.index.scanProgress;
    const base = { path: root, missing: false, groups: [], scanning: progress.scanning, failedCount: progress.failedCount };
    if (!root) return base;
    const norm = this.platform.normalizePath(root);
    const sep = this.platform.id === 'win32' ? '\\' : '/';
    const visible = this.config.settings.agentVisible;
    const agents = this.adapters.map((a) => a.id).filter((id) => visible[id]);
    const q = query.trim().toLowerCase();
    const rows = this.index.query({
      cwds: [norm],
      cwdPrefix: norm.endsWith(sep) ? norm : norm + sep,
      agents,
      text: query,
      alsoCwds: [],
      alsoAgents: q ? agents.filter((a) => AGENT_NAMES[a].toLowerCase().includes(q)) : [],
    });
    const keys = this.config.packageKeys();
    const groups = new Map<string, WorkspaceGroup>();
    for (const r of rows) {
      let g = groups.get(r.normCwd);
      if (!g) {
        g = { path: r.startCwd, folder: path.relative(root, r.startCwd) || path.basename(root) || root, missing: !dirCache.isDir(r.startCwd), sessions: [] };
        groups.set(r.normCwd, g);
      }
      g.sessions.push(this.toView(r, keys.get(r.normCwd) ?? ''));
    }
    return { ...base, missing: !dirCache.isDir(root), groups: [...groups.values()] };
  }

  private getSession(id: string): SessionView | null {
    const s = this.index.findById(id);
    if (!s) return null;
    return this.toView(s, this.config.packageKeys().get(s.normCwd) ?? '');
  }

  /**
   * 세션 삭제 대상 파일: 세션 기록 파일과 같은 이름의 하위 폴더(서브에이전트 기록 등).
   * 실행 중이거나 실행 여부를 알 수 없으면 거부한다(미결 19 결정: 휴지통 이동, 실행 중 삭제 금지)
   */
  private deleteTarget(id: string): DeleteTargetResult {
    if (!UUID_RE.test(id)) return { ok: false, reason: 'notFound' };
    const s = this.index.findById(id);
    if (!s || !isFile(s.file)) return { ok: false, reason: 'notFound' };
    if (!this.liveAvailable.get(s.agent)) return { ok: false, reason: 'statusUnknown' };
    const live = this.live.find((l) => l.sessionId === id);
    if (live || this.terminalOf(id, live) !== undefined) return { ok: false, reason: 'running' };
    const dir = s.file.slice(0, -'.jsonl'.length);
    return { ok: true, paths: isDir(dir) ? [s.file, dir] : [s.file] };
  }

  private toView(s: IndexedSession, packageId: string): SessionView {
    return { ...this.toSummary(s, packageId), firstPrompt: s.firstPrompt };
  }

  private toSummary(s: IndexedSession, packageId: string): SessionSummary {
    const live = this.live.find((l) => l.sessionId === s.id);
    const available = this.liveAvailable.get(s.agent) ?? false;
    const terminalId = this.terminalOf(s.id, live);
    return {
      id: s.id, agent: s.agent, packageId, startCwd: s.startCwd, branch: s.branch, title: s.title,
      model: s.model, turnCount: s.turnCount, lastActivityAt: s.lastActivityAt,
      runtime: !available ? 'unknown' : live ? ({ busy: 'working', idle: 'idle', waiting: 'waiting' } as const)[live.status] : 'stopped',
      // 판정 전(owner 없음)이면 차단하지 않는다. 확실히 앱 밖인 경우만 외부로 본다
      external: !!live && terminalId === undefined && this.pidOwner.get(live.pid) === null,
      terminalId,
    };
  }

  /** 세션이 열려 있는 앱 터미널: 에이전트 프로세스의 조상 셸, 또는 그 세션을 재개한 탭 */
  private terminalOf(sessionId: string, live?: LiveSession): number | undefined {
    const owner = live ? this.pidOwner.get(live.pid) : undefined;
    if (typeof owner === 'number' && this.terms.has(owner)) return owner;
    for (const [id, t] of this.terms) if (t.expectLive && t.resumeSessionId === sessionId) return id;
    return undefined;
  }

  // ---- 상태 감지 (03-architecture 6.3) ----

  /** 2초마다 돌기 때문에 느린 경우만 측정 로그에 남긴다(로그가 늘 남지 않도록) */
  private async pollStatus(): Promise<void> {
    const t0 = performance.now();
    await this.pollStatusOnce();
    const ms = performance.now() - t0;
    if (ms >= SLOW_POLL_MS) perf.span('pollStatus(느림)', ms);
  }

  private async pollStatusOnce(): Promise<void> {
    const results = await Promise.all(this.adapters.map(async (a) => [a, await a.liveStatus()] as const));
    this.live = [];
    for (const [a, st] of results) {
      this.liveAvailable.set(a.id, st.available);
      this.live.push(...st.sessions.map((l) => ({ ...l, agent: a.id })));
    }
    const pids = new Set(this.live.map((l) => l.pid));
    for (const pid of this.pidOwner.keys()) if (!pids.has(pid)) this.pidOwner.delete(pid);
    await this.resolveOwners([...pids].filter((pid) => !this.pidOwner.has(pid)));
    const busyOwned = this.updateTerms();
    this.updateSummary();
    const now = Date.now();
    if (this.lastPollAt) this.stats.addWork(now - this.lastPollAt, busyOwned);
    this.lastPollAt = now;

    const sig = JSON.stringify([[...this.liveAvailable], this.live.map((l) => [l.sessionId, l.pid, l.status, this.pidOwner.get(l.pid)])]);
    if (sig !== this.statusSig) {
      this.statusSig = sig;
      this.o.emit('sessions.changed', {});
    }
  }

  /** 새로 나타난 에이전트 프로세스가 어느 앱 터미널(셸)의 자손인지 판정한다 */
  private async resolveOwners(newPids: number[]): Promise<void> {
    if (!newPids.length) return;
    if (!this.terms.size) {
      // 열린 탭이 없을 때 이미 실행 중인 프로세스는 나중에 연 탭의 자손이 될 수 없다
      newPids.forEach((pid) => this.pidOwner.set(pid, null));
      return;
    }
    if (this.ancestryBusy) return;
    this.ancestryBusy = true;
    try {
      const parents = await this.platform.parentPids();
      if (!parents.size) return; // 조회 실패: 판정을 미루고 차단하지 않는다
      const shellToTerm = new Map([...this.terms].map(([id, t]) => [t.handle.pid, id]));
      for (const pid of newPids) {
        let cur: number | undefined = pid;
        let owner: number | null = null;
        for (let i = 0; i < ANCESTRY_DEPTH && cur; i++) {
          cur = parents.get(cur);
          if (cur && shellToTerm.has(cur)) {
            owner = shellToTerm.get(cur)!;
            break;
          }
        }
        this.pidOwner.set(pid, owner);
      }
    } finally {
      this.ancestryBusy = false;
    }
  }

  private ownedLive(id: number, t: Term): (LiveSession & { agent: AgentId })[] {
    return this.live.filter((l) => this.pidOwner.get(l.pid) === id || (t.expectLive && l.sessionId === t.resumeSessionId));
  }

  /** 탭 상태와 알림을 갱신하고, 앱 탭에서 작업 중인 에이전트 수를 돌려준다(이용 통계) */
  private updateTerms(): number {
    const seen = new Set<string>();
    let busyOwned = 0;
    for (const [id, t] of this.terms) {
      const owned = this.ownedLive(id, t);
      for (const l of owned) {
        seen.add(l.sessionId);
        if (l.status === 'busy') busyOwned++;
        if (this.stats.noteRunning(l.pid, l.sessionId)) this.o.emit('stats.changed', this.statsView());
        const kind = attentionKind(this.prevStatus.get(l.sessionId), l.status);
        this.prevStatus.set(l.sessionId, l.status);
        if (!kind) continue;
        const title = this.index.findById(l.sessionId)?.title ?? t.title;
        this.o.emit('agent.attention', { terminalId: id, sessionId: l.sessionId, agent: l.agent, kind, title });
      }
      if (t.expectLive) {
        const resumed = owned.some((l) => l.sessionId === t.resumeSessionId);
        if (resumed) t.seenLive = true;
        else if (t.seenLive) t.expectLive = false; // 재개한 에이전트가 종료됨
      }
      // 상태 기록을 읽지 못하면 재개 탭은 실행 중으로 본다(종료 확인을 건너뛰지 않도록)
      const unknown = t.expectLive && t.resumeAgent && !this.liveAvailable.get(t.resumeAgent);
      const running = owned.length > 0 || !!unknown;
      if (running !== t.agentRunning) {
        t.agentRunning = running;
        this.o.emit('terminal.updated', this.termInfo(id));
      }
    }
    for (const sid of this.prevStatus.keys()) if (!seen.has(sid)) this.prevStatus.delete(sid);
    return busyOwned;
  }

  // ---- 통계 (F5-5) ----

  private statsView(): StatsView {
    const tracking = this.config.settings.tokenTracking;
    const saved = this.stats.tokens;
    return {
      app: this.stats.app,
      tokens: { scannedAt: saved?.scannedAt, scanning: this.tokenScanning, providers: (saved?.providers ?? []).filter((p) => tracking[p.agent]) },
    };
  }

  /** 토큰 추적을 켠 에이전트의 로컬 기록을 스캔한다. 수동(새로고침)과 추적을 켤 때만 실행한다 */
  private async scanTokens(): Promise<void> {
    if (this.tokenScanning) return;
    this.tokenScanning = true;
    this.o.emit('stats.changed', this.statsView());
    const started = Date.now();
    try {
      const tracking = this.config.settings.tokenTracking;
      const providers = tracking.claude
        ? [await scanClaudeTokens(path.join(this.claudeHome.root, 'projects'), (id) => this.index.findById(id)?.turnCount ?? 0)]
        : [];
      this.stats.setTokens(Date.now(), providers);
      this.o.log(`토큰 스캔 완료 (${Date.now() - started}ms)`);
    } catch (e) {
      this.o.log(`토큰 스캔 실패: ${(e as Error).message}`);
    } finally {
      this.tokenScanning = false;
      this.o.emit('stats.changed', this.statsView());
    }
  }

  /** 작업 중인 에이전트 수가 바뀌면 알린다 (절전 방지) */
  private updateSummary(): void {
    const visible = this.config.settings.agentVisible;
    const working = this.live.filter((l) => l.status === 'busy' && visible[l.agent]).length;
    if (working === this.working) return;
    this.working = working;
    this.o.emit('status.summary', { working });
  }

  // ---- 터미널 ----

  private resolveShell(): ShellOption {
    const shells = this.platform.listShells();
    const { shellId, customPath } = this.config.settings.terminal;
    if (shellId === 'custom') {
      if (!isFile(customPath)) {
        const en = this.config.settings.language === 'en';
        throw new Error(en ? `Terminal program not found: ${customPath || '(no path)'}` : `지정한 터미널 프로그램을 찾을 수 없습니다: ${customPath || '(경로 없음)'}`);
      }
      return { id: 'custom', name: path.parse(customPath).name, path: customPath };
    }
    return shells.find((s) => s.id === shellId) ?? shells[0];
  }

  private spawnTerm(cwd: string, cols: number, rows: number, extra: Partial<Term> = {}): Term {
    const shell = this.resolveShell();
    const handle = this.ptys.spawn({ shellPath: shell.path, args: this.platform.shellArgs(shell.path), cwd, cols, rows, env: this.env });
    const t: Term = { handle, shellName: shell.name, cwd, title: shell.name, expectLive: false, seenLive: false, agentRunning: false, ...extra };
    this.terms.set(handle.id, t);
    return t;
  }

  private openTerminal({ cols, rows }: Methods['terminal.open']['params']): TerminalInfo {
    const t = this.spawnTerm(os.homedir(), cols, rows);
    return this.termInfo(t.handle.id);
  }

  /** 세션 재개: 재개 전 검사를 모두 통과해야 탭을 연다 (F3-3, F3-7, F3-8, F3-9) */
  private resume({ sessionId, cols, rows }: Methods['terminal.resume']['params']): ResumeResult {
    if (!UUID_RE.test(sessionId)) return { ok: false, reason: 'invalidId' };
    const live = this.live.find((l) => l.sessionId === sessionId);
    const existing = this.terminalOf(sessionId, live);
    if (existing !== undefined) return { ok: true, existing: true, terminal: this.termInfo(existing) };

    const s = this.index.findById(sessionId);
    if (!s) return { ok: false, reason: 'sessionNotFound' };
    const adapter = this.adapters.find((a) => a.id === s.agent);
    if (!adapter) return { ok: false, reason: 'cliMissing', detail: AGENT_NAMES[s.agent] };
    if (!isDir(s.startCwd)) return { ok: false, reason: 'cwdMissing', detail: s.startCwd };
    if (!isFile(s.file)) return { ok: false, reason: 'fileMissing', detail: s.file };
    const det = adapter.detect(this.env);
    if (!det.installed) return { ok: false, reason: 'cliMissing', detail: AGENT_NAMES[s.agent] };
    if (live && this.liveAvailable.get(s.agent) && this.pidOwner.get(live.pid) === null) return { ok: false, reason: 'external' };

    const t = this.spawnTerm(s.startCwd, cols, rows, {
      resumeSessionId: s.id,
      resumeAgent: s.agent,
      expectLive: true,
      title: `${AGENT_NAMES[s.agent]} · ${s.title}`,
    });
    const file = det.onPath ? adapter.cliName : det.cliPath!;
    this.typeCommand(t, buildCommandLine(this.platform.shellKind(t.handle.shellPath), file, adapter.resumeArgs(s.id)));
    this.o.emit('sessions.changed', {});
    return { ok: true, existing: false, terminal: this.termInfo(t.handle.id) };
  }

  /**
   * 패키지 폴더에서 새 세션 시작: 새 탭을 열고 에이전트 CLI를 인자 없이 실행한다.
   * 세션 ID는 실행 후에야 생기므로 재개 탭처럼 미리 연결하지 않고, 일반 탭처럼 프로세스 조상으로 실행 여부를 판정한다
   */
  private startSession({ packageId, agent, cols, rows }: Methods['terminal.startSession']['params']): StartSessionResult {
    const pkg = this.config.listPackages().find((x) => x.id === packageId);
    if (!pkg) return { ok: false, reason: 'packageNotFound' };
    if (!isDir(pkg.path)) return { ok: false, reason: 'cwdMissing', detail: pkg.path };
    const adapter = this.adapters.find((a) => a.id === agent);
    const det = adapter?.detect(this.env);
    if (!adapter || !det?.installed) return { ok: false, reason: 'cliMissing', detail: AGENT_NAMES[agent] };
    // resumeAgent는 탭 아이콘용. expectLive가 false라 실행 판정에는 쓰이지 않는다
    const t = this.spawnTerm(pkg.path, cols, rows, { resumeAgent: agent, title: `${AGENT_NAMES[agent]} · ${pkg.displayName}` });
    const file = det.onPath ? adapter.cliName : det.cliPath!;
    this.typeCommand(t, buildCommandLine(this.platform.shellKind(t.handle.shellPath), file, []));
    return { ok: true, terminal: this.termInfo(t.handle.id) };
  }

  /**
   * 셸 프롬프트가 뜬 뒤 명령을 입력한다. PowerShell 입력기는 긴 문자열과 Enter를 한 번에 받으면
   * 실행하지 않는 경우가 있어 Enter를 따로 보낸다(스파이크 3장)
   */
  private typeCommand(t: Term, line: string): void {
    const id = t.handle.id;
    void (async () => {
      await this.ptys.waitForQuiet(id, 400, 6000);
      this.ptys.write(id, line);
      await sleep(250);
      this.ptys.write(id, '\r');
    })();
  }

  /**
   * 탭 닫기. graceful이고 에이전트가 실행 중이면 먼저 정상 종료를 시도한다 (F1-4, 미결 21).
   * Claude는 Ctrl+C를 짧은 간격(400ms 이하)으로 두 번 보내면 종료된다(스파이크 6.2).
   * 작업 중이면 첫 Ctrl+C가 작업 중단일 수 있어 최대 3번 반복하고, 그래도 남으면 PTY를 닫는다.
   */
  private async closeTerminal(id: number, graceful: boolean): Promise<void> {
    const t = this.terms.get(id);
    if (!t) return;
    if (graceful && t.agentRunning) {
      const pids = this.ownedLive(id, t).map((l) => l.pid);
      for (let attempt = 0; attempt < 3 && this.ptys.has(id); attempt++) {
        this.ptys.write(id, '\x03');
        await sleep(150);
        this.ptys.write(id, '\x03');
        const gone = await waitUntil(() => pids.length > 0 && pids.every((p) => !isPidAlive(p)), 2500);
        if (gone) break;
      }
    }
    this.ptys.kill(id);
  }

  private onPtyExit(id: number, code: number): void {
    this.terms.delete(id);
    this.o.emit('terminal.exit', { id, code });
    this.o.emit('sessions.changed', {});
  }

  private termInfo(id: number): TerminalInfo {
    const t = this.terms.get(id)!;
    return { id, title: t.title, shellName: t.shellName, cwd: t.cwd, sessionId: t.resumeSessionId, agent: t.resumeAgent, agentRunning: t.agentRunning };
  }

  private listAgents(): AgentInfo[] {
    return this.adapters.map((a) => {
      const d = a.detect(this.env);
      return { id: a.id, name: AGENT_NAMES[a.id], installed: d.installed, cliPath: d.cliPath };
    });
  }
}

async function waitUntil(cond: () => boolean, maxMs: number): Promise<boolean> {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(200);
  }
  return cond();
}
