import { useSyncExternalStore, type ReactNode } from 'react';
import type { AccountView, AgentInfo, AgentUsage, PackageInfo, ScanProgress, SessionListResult, Settings, ShellOption, StatsView, TerminalInfo, UpdateState, WorkspaceListResult } from '../../shared/protocol';
import type { Pane, SplitDir } from './panes';

export interface DialogAction {
  label: string;
  value: string;
  kind?: 'accent' | 'danger';
}

export interface DialogState {
  title: string;
  body: ReactNode;
  actions: DialogAction[];
  resolve: (v: string | null) => void;
}

export interface TabState extends TerminalInfo {
  /** 정상 종료를 기다리는 중 */
  closing?: boolean;
  /** 분할했을 때 속한 영역. 분할하지 않으면 0 */
  pane: Pane;
}

export interface State {
  ready: boolean;
  packages: PackageInfo[];
  /** 좌측 목록용(검색어 없음) */
  all: SessionListResult;
  /** 우측 워크스페이스 목록(검색어 적용) */
  ws: WorkspaceListResult;
  query: string;
  scan: ScanProgress;
  tabs: TabState[];
  /** 포커스 영역에서 선택한 탭 */
  activeTab?: number;
  /** 분할했을 때 다른 영역에 보이는 탭 */
  otherTab?: number;
  /** 터미널 영역 분할 방향. 없으면 분할하지 않음 */
  split?: SplitDir;
  settings?: Settings;
  agents: AgentInfo[];
  shells: ShellOption[];
  leftHidden: boolean;
  rightHidden: boolean;
  /** 작업 중인 에이전트 수 (절전 방지) */
  working: number;
  /** 좌측 패키지·브랜치의 사용자 지정 펼침 상태(true=펼침). 지정이 없으면 활성 세션 유무를 따른다 */
  openL: ReadonlyMap<string, boolean>;
  foldedR: ReadonlySet<string>;
  settingsOpen: boolean;
  /** 설정 창을 열 때 보여줄 분류 */
  settingsSection: string;
  /** 구독 사용량 (F6-1) */
  usage: AgentUsage[];
  /** 통계 및 사용량 (F5-5). 설정 화면을 열 때 받아 온다 */
  stats?: StatsView;
  accounts: AccountView[];
  /** 앱 업데이트 상태(Main이 알려 준다). 아직 받기 전이면 없다 */
  update?: UpdateState;
  /** 사용자가 닫은 '읽지 못한 파일' 알림의 건수. 건수가 바뀌면 다시 보인다 */
  noticeDismissed: number;
  dialog?: DialogState;
  toast?: { text: string; seq: number };
}

const emptyList: SessionListResult = { sessions: [], scanning: true, failedCount: 0 };

let state: State = {
  ready: false,
  packages: [],
  all: emptyList,
  ws: { path: '', missing: false, groups: [], scanning: true, failedCount: 0 },
  query: '',
  scan: { scanning: true, done: 0, total: 0, failedCount: 0 },
  tabs: [],
  agents: [],
  shells: [],
  leftHidden: false,
  rightHidden: false,
  working: 0,
  openL: new Map(),
  foldedR: new Set(),
  settingsOpen: false,
  settingsSection: 'agents',
  usage: [],
  accounts: [],
  noticeDismissed: 0,
};

const subs = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  subs.forEach((fn) => fn());
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    () => select(state),
  );
}

/** 두 객체의 1단계 필드가 모두 같은지(행 컴포넌트의 memo 비교용) */
export function sameFields(a: object, b: object): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

export function toggleIn(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}
