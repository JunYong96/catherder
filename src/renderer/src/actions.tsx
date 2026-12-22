import type { ReactNode } from 'react';
import { AGENT_NAMES, type AgentAttention, type AgentId, type AgentUsage, type DeepPartial, type PackageInfo, type ResumeFailure, type Settings, type TerminalInfo } from '../../shared/protocol';
import { t, type TKey } from './i18n';
import { AgentIcon } from './icons';
import * as panes from './panes';
import { core } from './rpc';
import { getState, setState, type DialogAction, type State } from './store';
import { currentSize, disposeAllTerminals, disposeTerminal, focusTerminal, setTerminalTheme } from './terminals';

// ---- 공통: 안내 창, 알림 ----

export function dialog(title: string, body: ReactNode, actions: DialogAction[]): Promise<string | null> {
  return new Promise((resolve) => setState({ dialog: { title, body, actions, resolve } }));
}

export function closeDialog(value: string | null): void {
  const d = getState().dialog;
  setState({ dialog: undefined });
  d?.resolve(value);
}

const OK = (): DialogAction[] => [{ label: t('ok'), value: 'ok', kind: 'accent' }];

export function toast(text: string): void {
  setState((s) => ({ toast: { text, seq: (s.toast?.seq ?? 0) + 1 } }));
}

export function fail(err: unknown): void {
  toast((err as Error).message || t('requestFailed'));
}

// ---- 연결과 목록 갱신 ----

let refreshTimer: number | undefined;
let firstConnect = true;

/** Main이 넘겨 준 포트로 Core에 연결한다. Core 재시작 후에는 새 포트가 다시 온다 */
export async function connect(port: MessagePort): Promise<void> {
  core.attach(port);
  if (!firstConnect) {
    // Core가 다시 시작되면 그 안의 터미널도 모두 종료된 상태다
    disposeAllTerminals();
    setState({ tabs: [], activeTab: undefined, otherTab: undefined, split: undefined });
    toast(t('coreRestarted'));
  }
  firstConnect = false;
  try {
    const [packages, settings, agents, shells, summary, usage, accounts] = await Promise.all([
      core.request('packages.list', {}),
      core.request('settings.get', {}),
      core.request('agents.list', {}),
      core.request('shells.list', {}),
      core.request('status.summary', {}),
      core.request('usage.get', {}),
      core.request('accounts.list', {}),
    ]);
    setState({ ready: true, packages, agents, shells, working: summary.working, usage, accounts });
    applySettings(settings);
    await refreshLists();
  } catch (err) {
    fail(err);
  }
}

export function wireEvents(): void {
  core.on('packages.changed', (packages) => setState({ packages }));
  core.on('sessions.changed', () => scheduleRefresh());
  core.on('scan.progress', (scan) => {
    setState({ scan });
    if (!scan.scanning) scheduleRefresh();
  });
  core.on('settings.changed', applySettings);
  core.on('terminal.updated', (t) => setState((s) => ({ tabs: s.tabs.map((x) => (x.id === t.id ? { ...x, ...t } : x)) })));
  core.on('terminal.exit', ({ id }) => removeTab(id));
  core.on('agent.attention', onAttention);
  core.on('status.summary', ({ working }) => {
    setState({ working });
    syncKeepAwake();
  });
  core.on('usage.changed', mergeUsage);
  core.on('stats.changed', (stats) => setState({ stats }));
  window.catherder.onNotifyClicked((id) => {
    if (getState().tabs.some((x) => x.id === id)) selectTab(id);
  });
  void loadUpdate();
}

// ---- 앱 업데이트 (planning/08-auto-update.md) ----

async function loadUpdate(): Promise<void> {
  window.catherder.update.onState((update) => {
    const prev = getState().update;
    setState({ update });
    // 사용자가 누른 확인·다운로드가 실패했을 때만 알린다(자동 확인의 실패는 Main이 상태에 넣지 않는다)
    if (update.phase === 'error' && update.problem && prev?.phase !== 'error') toast(t(`updateProb_${update.problem}` as TKey));
  });
  try {
    setState({ update: await window.catherder.update.getState() });
  } catch (err) {
    fail(err);
  }
}

export const checkUpdate = (): Promise<void> => window.catherder.update.check().catch(fail);
export const downloadUpdate = (): Promise<void> => window.catherder.update.download().catch(fail);

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function scheduleRefresh(): void {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => void refreshLists(), 120);
}

export async function refreshLists(): Promise<void> {
  const q = getState().query;
  // 우측 패널이 숨겨져 있으면 워크스페이스 목록은 요청하지 않는다. 다시 열 때 갱신한다(setPanelHidden)
  const wantWs = !getState().rightHidden;
  try {
    const [all, ws] = await Promise.all([
      core.request('sessions.list', { query: '' }),
      wantWs ? core.request('workspace.list', { query: q }) : undefined,
    ]);
    // 렌더러가 연결되기 전에 끝난 스캔의 완료 이벤트는 받지 못하므로 목록 결과로 스캔 상태를 맞춘다
    const s = getState();
    const patch: Partial<State> = {};
    // 내용이 같으면 상태를 바꾸지 않아 다시 그리지 않는다
    if (!sameJson(all, s.all)) patch.all = all;
    if (ws && s.query === q && !sameJson(ws, s.ws)) patch.ws = ws;
    if (s.scan.scanning !== all.scanning || s.scan.failedCount !== all.failedCount) patch.scan = { ...s.scan, scanning: all.scanning, failedCount: all.failedCount };
    if (Object.keys(patch).length) setState(patch);
  } catch (err) {
    fail(err);
  }
}

export function setQuery(query: string): void {
  setState({ query });
  scheduleRefresh();
}

export async function refreshSessions(): Promise<void> {
  setState((s) => ({ scan: { ...s.scan, scanning: true }, noticeDismissed: 0 }));
  try {
    await core.request('sessions.refresh', {});
    const agents = await core.request('agents.list', {});
    setState({ agents });
  } catch (err) {
    fail(err);
  }
}

// ---- 설정 ----

/** section: 처음 보여줄 분류(예: 사용량 팝업의 '계정 관리…' → agents) */
export function openSettings(section = 'agents'): void {
  setState({ settingsOpen: true, settingsSection: section });
}

/** 설정 창을 닫고 활성 터미널로 포커스를 돌려준다 */
export function closeSettings(): void {
  setState({ settingsOpen: false });
  const id = getState().activeTab;
  if (id !== undefined) focusTerminal(id);
}

function applySettings(settings: Settings): void {
  document.documentElement.dataset.theme = settings.theme;
  document.documentElement.lang = settings.language;
  setTerminalTheme(settings.theme);
  window.catherder.setZoom(settings.zoom / 100);
  setState({ settings, leftHidden: settings.layout.leftHidden, rightHidden: settings.layout.rightHidden });
  syncKeepAwake();
}

/** 좌·우 패널 숨김. 다음 실행에도 유지한다 */
export function setPanelHidden(side: 'left' | 'right', hidden: boolean): void {
  setState(side === 'left' ? { leftHidden: hidden } : { rightHidden: hidden });
  if (side === 'right' && !hidden) scheduleRefresh(); // 숨겨 둔 동안 건너뛴 워크스페이스 목록을 가져온다
  void updateSettings({ layout: side === 'left' ? { leftHidden: hidden } : { rightHidden: hidden } });
}

// ---- 절전 방지 (F6-2) ----

export const keepAwakeActive = (s = getState()) =>
  s.settings?.sleep === 'on' || (s.settings?.sleep === 'agent' && s.working > 0);

let awake: boolean | undefined;
function syncKeepAwake(): void {
  const on = keepAwakeActive();
  if (on === awake) return;
  awake = on;
  window.catherder.keepAwake(on);
}

// ---- 알림 (F5-3) ----

/** 앱 탭의 에이전트가 작업을 마쳤거나 입력을 기다린다. 그 탭을 보고 있으면 알리지 않는다 */
function onAttention(a: AgentAttention): void {
  const s = getState();
  const n = s.settings?.notifications;
  if (!n?.enabled || !(a.kind === 'done' ? n.done : n.input)) return;
  // 분할했으면 양쪽에 보이는 탭 모두 보고 있는 것으로 본다
  if (document.hasFocus() && (s.activeTab === a.terminalId || s.otherTab === a.terminalId) && !s.settingsOpen) return;
  window.catherder.notify({
    title: t(a.kind === 'done' ? 'notifyDone' : 'notifyInput'),
    body: t('notifyBody', { agent: AGENT_NAMES[a.agent], title: a.title }),
    silent: n.sound === 'mute',
    terminalId: a.terminalId,
  });
}

export function sendTestNotification(): void {
  const n = getState().settings?.notifications;
  window.catherder.notify({ title: t('notifyTestTitle'), body: t('notifyTestBody'), silent: n?.sound === 'mute' });
}

export async function updateSettings(patch: DeepPartial<Settings>): Promise<void> {
  try {
    applySettings(await core.request('settings.set', { patch }));
  } catch (err) {
    fail(err);
  }
}

// ---- 사용량·통계·계정 (3차) ----

function mergeUsage(list: AgentUsage[]): void {
  setState((s) => ({ usage: [...s.usage.filter((u) => !list.some((x) => x.agent === u.agent)), ...list] }));
}

/** 즉시 다시 조회한다. Core가 요청 제한(직전 조회 후 1분)을 지키므로 여러 번 눌러도 안전하다 */
export async function refreshUsage(): Promise<void> {
  try {
    mergeUsage(await core.request('usage.refresh', {}));
  } catch (err) {
    fail(err);
  }
}

export async function loadStats(): Promise<void> {
  try {
    const [stats, accounts] = await Promise.all([core.request('stats.get', {}), core.request('accounts.list', {})]);
    setState({ stats, accounts });
  } catch (err) {
    fail(err);
  }
}

export async function scanTokens(): Promise<void> {
  try {
    await core.request('stats.scan', {});
  } catch (err) {
    fail(err);
  }
}

// ---- 패키지 (F2) ----

export async function addPackageFlow(): Promise<void> {
  const picked = await window.catherder.pickFolder();
  if (!picked) return; // 선택 창을 취소하면 아무 변화가 없다 (F2-1)
  try {
    const r = await core.request('packages.add', { path: picked });
    if (r.ok) {
      toast(t('pkgAdded', { name: r.pkg.displayName }));
      return;
    }
    const title = t(({ duplicate: 'pkgDuplicate', unreadable: 'pkgUnreadable', notDirectory: 'pkgNotDir' } as const)[r.reason]);
    const desc = r.reason === 'unreadable' ? <p className="m-desc">{t('pkgCheckPerm')}</p> : null;
    await dialog(title, <><code>{r.path}</code>{desc}</>, OK());
  } catch (err) {
    fail(err);
  }
}

export async function removePackage(id: string): Promise<void> {
  try {
    await core.request('packages.remove', { id });
  } catch (err) {
    fail(err);
  }
}

// ---- 터미널 (F1) ----

function addTab(t: TerminalInfo, pane?: panes.Pane): void {
  setState((s) => panes.add(s, t, pane));
}

function removeTab(id: number): void {
  disposeTerminal(id);
  setState((s) => panes.remove(s, id));
}

/** pane: 탭 줄의 +를 누른 영역. 없으면 포커스 영역 */
export async function newTerminal(pane?: panes.Pane): Promise<void> {
  try {
    addTab(await core.request('terminal.open', currentSize(getState().activeTab)), pane);
  } catch (err) {
    fail(err);
  }
}

export function selectTab(id: number): void {
  setState((s) => panes.select(s, id));
}

export function cycleTab(dir: 1 | -1): void {
  setState((s) => panes.cycle(s, dir));
}

let splitting = false;

/** 터미널 영역을 나눈다. 탭이 하나뿐이면 새 영역에 새 셸을 연다. 이미 나뉘어 있으면 방향만 바꾼다 */
export async function splitTab(dir: panes.SplitDir, id = getState().activeTab): Promise<void> {
  if (id === undefined || splitting) return;
  const s = getState();
  if (s.split || s.tabs.length > 1) {
    setState(panes.split(s, id, dir));
    return;
  }
  splitting = true; // 단축키를 누르고 있어도 셸을 하나만 연다
  try {
    const t = await core.request('terminal.open', currentSize(id));
    setState((now) => panes.split(panes.add(now, t), t.id, dir));
  } catch (err) {
    fail(err);
  } finally {
    splitting = false;
  }
}

export function moveTab(id: number): void {
  setState((s) => panes.move(s, id));
}

/** 끌던 탭을 탭 줄이나 다른 영역에 놓았다. 탭을 누르며 터미널에서 떠난 포커스를 되돌린다 */
export function dropTab(id: number, pane: panes.Pane, before?: number): void {
  setState((s) => panes.place(s, id, pane, before));
  requestAnimationFrame(() => focusTerminal(id));
}

/** 끌던 탭을 터미널 가장자리에 놓아 나눈다 */
export function dropSplit(id: number, dir: panes.SplitDir, side: panes.Pane): void {
  setState((s) => panes.split(s, id, dir, side));
  requestAnimationFrame(() => focusTerminal(id));
}

export function unsplitTabs(): void {
  setState((s) => panes.unsplit(s));
}

/** 에이전트가 실행 중인 탭은 확인 후 세션을 먼저 정상 종료하고 닫는다. 일반 셸 탭은 바로 닫는다 (F1-4) */
export async function closeTab(id: number): Promise<void> {
  const tab = getState().tabs.find((t) => t.id === id);
  if (!tab || tab.closing) return;
  if (tab.agentRunning) {
    const v = await dialog(
      t('closeRunningTitle'),
      <>
        <p>{t('closeRunningBody', { title: tab.title })}</p>
        <p className="m-desc">{t('closeRunningDesc')}</p>
      </>,
      [{ label: t('cancel'), value: 'cancel' }, { label: t('closeRunningOk'), value: 'ok', kind: 'danger' }],
    );
    if (v !== 'ok') return;
  }
  setClosing([id]);
  try {
    await core.request('terminal.close', { id, graceful: tab.agentRunning });
  } catch (err) {
    fail(err);
  }
}

function setClosing(ids: number[]): void {
  setState((s) => ({ tabs: s.tabs.map((t) => (ids.includes(t.id) ? { ...t, closing: true } : t)) }));
}

let quitting = false;

/**
 * 앱 종료: 실행 중인 에이전트가 있으면 확인 → 승인 시 세션을 모두 정상 종료한 뒤 앱을 닫는다 (F1-5)
 * update=true: 받아 둔 업데이트를 설치하려고 재시작한다. 설치하는 동안 창이 사라지므로 에이전트가 없어도 안내를 위해 확인을 받는다.
 * 세션을 모두 종료한 뒤에 Main이 설치를 시작한다.
 */
export async function requestQuit(opts: { update?: boolean } = {}): Promise<void> {
  if (quitting || getState().dialog) return;
  const update = opts.update === true;
  const running = getState().tabs.filter((t) => t.agentRunning);
  if (running.length || update) {
    const v = await dialog(
      update ? t('updateRestartTitle') : t('quitTitle'),
      <>
        {update && <p>{t('updateRestartBody', { v: getState().update?.version ?? '' })}</p>}
        {running.length > 0 && (
          <>
            <p>{t('quitBody', { n: running.length })}</p>
            <ul className="m-list">{running.map((x) => <li key={x.id}>{x.title}</li>)}</ul>
            <p className="m-desc">{t('quitDesc')}</p>
          </>
        )}
        {update && <p className="m-desc">{t('updateRestartDesc')}</p>}
      </>,
      // 작업 중인 세션이 끊길 수 있을 때는 위험 표시, 아니면 일반 확인
      [{ label: t('cancel'), value: 'cancel' }, { label: update ? t('updateRestartOk') : t('quitOk'), value: 'ok', kind: running.length ? 'danger' : 'accent' }],
    );
    if (v !== 'ok') return;
    quitting = true;
    if (running.length) {
      setClosing(running.map((t) => t.id));
      await Promise.all(running.map((t) => core.request('terminal.close', { id: t.id, graceful: true }).catch(() => null)));
    }
  }
  quitting = true;
  window.catherder.confirmQuit(update);
}

// ---- 세션 재개 (F3) ----

const FAILURE_TEXT: Record<Exclude<ResumeFailure, 'external'>, TKey> = {
  invalidId: 'resumeInvalidId',
  sessionNotFound: 'resumeNotFound',
  cwdMissing: 'resumeCwdMissing',
  fileMissing: 'resumeFileMissing',
  cliMissing: 'resumeCliMissing',
};

export async function activateSession(sessionId: string): Promise<void> {
  try {
    const r = await core.request('terminal.resume', { sessionId, ...currentSize(getState().activeTab) });
    if (r.ok) {
      if (r.existing) selectTab(r.terminal.id); // 이미 열린 세션은 기존 탭으로 이동 (F3-7)
      else addTab(r.terminal);
      return;
    }
    if (r.reason === 'external') {
      await dialog(
        t('externalTitle'),
        <>
          <p>{t('externalBody')}</p>
          <p className="m-desc">{t('externalDesc')}</p>
        </>,
        OK(),
      );
      return;
    }
    const hint =
      r.reason === 'cwdMissing' ? t('resumeHintCwd')
      : r.reason === 'cliMissing' ? t('resumeHintCli', { agent: r.detail ?? t('agentFallback') })
      : '';
    await dialog(
      t('resumeFailTitle'),
      <>
        <p>{t('resumeCause', { reason: t(FAILURE_TEXT[r.reason]) })}</p>
        {r.detail && r.reason !== 'cliMissing' && <code>{r.detail}</code>}
        {hint && <p className="m-desc">{hint}</p>}
      </>,
      OK(),
    );
  } catch (err) {
    fail(err);
  }
}

/**
 * 패키지에서 새 세션 시작: 먼저 에이전트를 고르게 하고, 고른 에이전트의 CLI를 패키지 폴더에서 실행한다.
 * 에이전트가 하나여도 고르는 창을 보여준다(추후 에이전트 추가 대비, 사용자 결정)
 */
export async function startSessionFlow(pkg: PackageInfo): Promise<void> {
  const agents = getState().agents;
  const pick = (
    <div className="agent-pick">
      {agents.map((a) => (
        <button key={a.id} className="pick-row" data-pick-agent={a.id} disabled={!a.installed} onClick={() => closeDialog(a.id)}>
          <AgentIcon agent={a.id} />
          <span className="grow">{a.name}</span>
          {!a.installed && <span className="muted">{t('notInstalled')}</span>}
        </button>
      ))}
    </div>
  );
  const agent = (await dialog(t('newSessionTitle', { name: pkg.displayName }), pick, [{ label: t('cancel'), value: 'cancel' }])) as AgentId | null;
  if (!agent) return;
  try {
    const r = await core.request('terminal.startSession', { packageId: pkg.id, agent, ...currentSize(getState().activeTab) });
    if (r.ok) {
      addTab(r.terminal);
      return;
    }
    const reason = { packageNotFound: 'newSessionNoPkg', cwdMissing: 'resumeCwdMissing', cliMissing: 'resumeCliMissing' } as const;
    const hint = r.reason === 'cwdMissing' ? t('resumeHintCwd') : r.reason === 'cliMissing' ? t('resumeHintCli', { agent: r.detail ?? t('agentFallback') }) : '';
    await dialog(
      t('newSessionFailTitle'),
      <>
        <p>{t('resumeCause', { reason: t(reason[r.reason]) })}</p>
        {r.detail && r.reason === 'cwdMissing' && <code>{r.detail}</code>}
        {hint && <p className="m-desc">{hint}</p>}
      </>,
      OK(),
    );
  } catch (err) {
    fail(err);
  }
}

// ---- 세션 점 메뉴 (F3-4) ----

export async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(t('copyFailed'));
  }
}

export async function openSessionDir(sessionId: string): Promise<void> {
  if (!(await window.catherder.openSessionDir(sessionId))) toast(t('openDirFailed'));
}

/**
 * 터미널 출력의 URL·경로를 연다. 열 수 있는지와 실행 확인은 Main이 판단하고, 여기서는 결과만 안내한다.
 * 상대 경로는 탭을 연 폴더 기준이다(탭 안에서 cd 해도 바뀌지 않는다)
 */
export async function openTerminalLink(tabId: number, kind: 'url' | 'path', text: string): Promise<void> {
  try {
    if (kind === 'url') {
      if (!(await window.catherder.openUrl(text))) toast(t('linkOpenFailed'));
      return;
    }
    const r = await window.catherder.openPath(text, getState().tabs.find((tab) => tab.id === tabId)?.cwd ?? '');
    if (r === 'notFound') toast(t('linkNotFound', { path: text }));
    else if (r === 'failed') toast(t('linkOpenFailed'));
  } catch (err) {
    fail(err);
  }
}

/** 세션 삭제 (F3-6, 미결 19 결정): 확인 후 세션 파일을 휴지통으로 옮긴다. 실행 중인 세션은 Core가 거부한다 */
export async function deleteSession(sessionId: string, title: string): Promise<void> {
  const v = await dialog(
    t('deleteTitle'),
    <>
      <p>{t('deleteBody', { title })}</p>
      <p className="m-desc">{t('deleteDesc')}</p>
    </>,
    [{ label: t('cancel'), value: 'cancel' }, { label: t('deleteOk'), value: 'ok', kind: 'danger' }],
  );
  if (v !== 'ok') return;
  try {
    const r = await window.catherder.trashSession(sessionId);
    if (r.ok) {
      toast(t('deleted'));
      return;
    }
    const reason = ({ running: 'deleteRunning', statusUnknown: 'deleteStatusUnknown', notFound: 'deleteNotFound', trashFailed: 'deleteTrashFailed' } as const)[r.reason];
    await dialog(t('deleteFailTitle'), <p>{t(reason)}</p>, OK());
  } catch (err) {
    fail(err);
  }
}
