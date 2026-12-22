// UI ↔ Core RPC 계약. 양쪽이 공유하는 유일한 타입 정의다.
// 규칙: 모든 메시지는 JSON 직렬화가 가능해야 한다(나중에 Core를 데몬으로 옮기면 파이프로 보내기 때문).

export const PROTOCOL_VERSION = 1;

export type AgentId = 'claude' | 'codex' | 'gemini';
export const AGENT_NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };

export interface PackageInfo {
  id: string;
  path: string;
  displayName: string;
  addedAt: number;
  /** 등록한 경로가 사라졌으면 true (F7-3) */
  missing: boolean;
}

/**
 * 세션의 실행 상태. working=작업 중, idle=대기(다음 프롬프트를 기다림), waiting=입력/선택 필요(권한 확인 창 등),
 * stopped=실행 중 아님, unknown=상태 기록을 읽지 못함
 */
export type SessionRuntime = 'working' | 'idle' | 'waiting' | 'stopped' | 'unknown';

export interface SessionView {
  id: string;
  agent: AgentId;
  packageId: string;
  startCwd: string;
  branch?: string;
  title: string;
  firstPrompt: string;
  model?: string;
  turnCount: number;
  lastActivityAt: number;
  runtime: SessionRuntime;
  /** CatHerder 밖의 터미널에서 실행 중 (F3-9) */
  external: boolean;
  /** 이 세션이 열려 있는 앱 터미널 ID */
  terminalId?: number;
}

/** 좌측 목록용. 첫 프롬프트는 우측 카드 미리보기에만 쓰이므로 싣지 않는다 */
export type SessionSummary = Omit<SessionView, 'firstPrompt'>;

export interface SessionListResult {
  sessions: SessionSummary[];
  scanning: boolean;
  /** 읽지 못해 제외한 세션 파일 수 (F7-2) */
  failedCount: number;
}

/** 우측 워크스페이스 목록의 그룹: 세션을 시작한 폴더 하나 */
export interface WorkspaceGroup {
  /** 시작 폴더 경로 */
  path: string;
  /** 워크스페이스 기준 상대 경로. 워크스페이스 폴더 자체면 그 폴더 이름 */
  folder: string;
  /** 폴더가 사라졌으면 true */
  missing: boolean;
  sessions: SessionView[];
}

export interface WorkspaceListResult {
  /** 설정한 워크스페이스 경로. 비어 있으면 설정 전 */
  path: string;
  /** 워크스페이스 폴더가 없으면 true */
  missing: boolean;
  /** 최근 활동순 */
  groups: WorkspaceGroup[];
  scanning: boolean;
  failedCount: number;
}

export interface ScanProgress {
  scanning: boolean;
  done: number;
  total: number;
  failedCount: number;
}

export interface TerminalInfo {
  id: number;
  /** 탭 이름. 세션 탭은 '에이전트 · 세션 제목' */
  title: string;
  shellName: string;
  /** 탭을 연 폴더. 터미널 출력의 상대 경로를 해석하는 기준이다(탭 안에서 cd 해도 바뀌지 않는다) */
  cwd: string;
  sessionId?: string;
  agent?: AgentId;
  /** 이 탭에서 에이전트가 실행 중이면 true. 탭 닫기·앱 종료 확인에 쓴다 (F1-4) */
  agentRunning: boolean;
}

export interface ShellOption {
  id: string;
  name: string;
  path: string;
}

/** 터미널에서 클릭한 경로를 연 결과. cancelled는 실행 확인창에서 사용자가 취소한 경우 */
export type OpenPathResult = 'opened' | 'notFound' | 'cancelled' | 'failed';

export type Theme = 'dark' | 'light';
export type Language = 'ko' | 'en';
/** 절전 방지 (F6-2): on=항상, agent=에이전트가 작업하는 동안만, off=해제 */
export type SleepMode = 'on' | 'agent' | 'off';
export const ZOOM_MIN = 80;
export const ZOOM_MAX = 150;
export const PANEL_WIDTH_MAX = 1000;

export interface Settings {
  theme: Theme;
  language: Language;
  /** UI 줌 배율(%), 80~150, 10 단위 (F5-4) */
  zoom: number;
  terminal: { shellId: string; customPath: string };
  agentVisible: Record<AgentId, boolean>;
  /** 알림 (F5-3) */
  notifications: { enabled: boolean; done: boolean; input: boolean; sound: 'mute' | 'system' };
  sleep: SleepMode;
  /** 패널 폭(px, 0이면 기본 폭)과 숨김 상태, 터미널 분할 비율(첫 영역의 %, 0이면 반반) */
  layout: { leftWidth: number; rightWidth: number; leftHidden: boolean; rightHidden: boolean; splitRatio: number };
  /** 우측 워크스페이스 목록의 기준 경로. 이 경로 아래에서 시작한 세션을 모두 보여준다. 비어 있으면 설정 전 */
  workspacePath: string;
  /** 폴더 선택 창을 마지막으로 연 위치 */
  lastPickDir: string;
  /** 구독 사용량 (F6-1). serverQuery=사용량 API를 직접 조회(미결 13 결정) */
  usage: { serverQuery: boolean };
  /** 토큰 추적(F5-5)을 켠 에이전트. 세션 노출(agentVisible)과 별개다 */
  tokenTracking: Record<AgentId, boolean>;
  /** 앱 업데이트. check=새 버전을 자동으로 확인(시작 직후와 6시간마다). 끄면 '지금 확인'을 누를 때만 접속한다 */
  update: { check: boolean };
}

// ---- 앱 업데이트 (planning/08-auto-update.md) ----

/** idle=대기, checking=확인 중, available=새 버전 있음, downloading=받는 중, ready=설치 준비 끝, error=실패 */
export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error';
/** network=확인·다운로드 연결 실패, verify=서명 검증 실패, install=설치 시작 실패 */
export type UpdateProblem = 'network' | 'verify' | 'install';
export interface UpdateState {
  /** 업데이트 기능을 쓸 수 있는 빌드인가(설치된 앱이고 서명 키가 들어 있을 때만 true). false면 화면에 아무것도 보이지 않는다 */
  enabled: boolean;
  phase: UpdatePhase;
  /** available·downloading·ready 일 때 새 버전 */
  version?: string;
  /** downloading 일 때 진행률(0~100) */
  percent?: number;
  problem?: UpdateProblem;
  /** 마지막으로 확인을 마친 시각 */
  checkedAt?: number;
  /** 가장 최근 확인에서 새 버전이 없었는가('지금 확인'을 눌렀을 때 안내용) */
  upToDate?: boolean;
}

// ---- 3차: 사용량·통계·계정 ----

export type UsageWindowKind = 'five_hour' | 'seven_day' | 'seven_day_opus' | 'seven_day_sonnet';
/** 요금제 사용 한도 창(구독). percent는 0~100 */
export interface UsageWindow {
  kind: UsageWindowKind;
  percent: number;
  resetsAt?: number;
}
/** 월 사용 크레딧(사용량 기반 좌석·추가 사용량). 금액은 통화 단위(예: 달러) */
export interface UsageCredit {
  used: number;
  limit: number;
  currency: string;
  percent: number;
  /** 다음 초기화 시각. 서버가 주지 않아 매월 1일 UTC 00:00으로 계산한다 */
  resetsAt: number;
}
/**
 * 값을 새로 얻지 못한 이유. off=서버 조회 꺼짐, noLogin=로그인 기록 없음, expired=로그인 만료,
 * rateLimited=요청 제한(429), rejected=인증 거부, network=연결 실패, format=응답 형식이 바뀜
 */
export type UsageProblem = 'off' | 'noLogin' | 'expired' | 'rateLimited' | 'rejected' | 'network' | 'format';
export interface AgentUsage {
  agent: AgentId;
  /** 값을 얻은 시각. 없으면 보여줄 값이 없다 */
  fetchedAt?: number;
  /** server=직접 조회, cache=Claude Code가 저장해 둔 조회 결과 */
  source?: 'server' | 'cache';
  windows: UsageWindow[];
  credit?: UsageCredit;
  /** 상태바에 보여줄 대표 사용률(가장 높은 한도 창, 없으면 월 크레딧) */
  percent?: number;
  problem?: UsageProblem;
  checking: boolean;
}

/** 로그인 계정(읽기 전용, F5-1). 계정 = 에이전트 설정 폴더 하나 */
export interface AccountView {
  agent: AgentId;
  configDir: string;
  email?: string;
  name?: string;
  organization?: string;
  organizationType?: string;
  seatTier?: string;
  rateLimitTier?: string;
}

export interface TokenTotals {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}
/** 공급자별 토큰 집계(F5-5). tokens는 하위 에이전트를 포함한 합계, subagent는 그중 하위 에이전트 몫 */
export interface ProviderTokens {
  agent: AgentId;
  models: string[];
  tokens: TokenTotals;
  subagent: TokenTotals;
  /** 직접 대화 세션 수(하위 에이전트 제외) */
  sessions: number;
  turns: number;
  subagentRuns: number;
}
export interface TokenReport {
  scannedAt?: number;
  scanning: boolean;
  providers: ProviderTokens[];
}
/** CatHerder 이용 통계: 앱 탭에서 실행된 에이전트 기준 */
export interface AppStats {
  since: number;
  agentsStarted: number;
  workMs: number;
}
export interface StatsView {
  app: AppStats;
  tokens: TokenReport;
}

/** 앱 탭에서 실행 중인 에이전트가 주의를 끌어야 하는 상태가 됐다 (F5-3). done=작업 완료, input=입력/선택 필요 */
export interface AgentAttention {
  terminalId: number;
  sessionId: string;
  agent: AgentId;
  kind: 'done' | 'input';
  title: string;
}

/** 세션 삭제(휴지통 이동) 대상. Main이 휴지통으로 옮긴다 (F3-6, 미결 19) */
export type DeleteTargetResult =
  | { ok: true; paths: string[] }
  | { ok: false; reason: 'notFound' | 'running' | 'statusUnknown' };

export interface AgentInfo {
  id: AgentId;
  name: string;
  installed: boolean;
  cliPath?: string;
}

export type AddPackageResult =
  | { ok: true; pkg: PackageInfo }
  | { ok: false; reason: 'duplicate' | 'unreadable' | 'notDirectory'; path: string };

export type ResumeFailure = 'invalidId' | 'sessionNotFound' | 'cwdMissing' | 'fileMissing' | 'cliMissing' | 'external';

export type ResumeResult =
  | { ok: true; terminal: TerminalInfo; existing: boolean }
  | { ok: false; reason: ResumeFailure; detail?: string };

/** 패키지에서 새 세션 시작 (F2) */
export type StartSessionResult =
  | { ok: true; terminal: TerminalInfo }
  | { ok: false; reason: 'packageNotFound' | 'cwdMissing' | 'cliMissing'; detail?: string };

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** 요청/응답 메서드: 이름 → 인자와 결과 타입 */
export interface Methods {
  'app.hello': { params: Record<string, never>; result: { version: number; platform: string } };
  'app.shutdown': { params: Record<string, never>; result: null };
  'packages.list': { params: Record<string, never>; result: PackageInfo[] };
  'packages.add': { params: { path: string }; result: AddPackageResult };
  'packages.remove': { params: { id: string }; result: null };
  'sessions.list': { params: { query: string }; result: SessionListResult };
  'workspace.list': { params: { query: string }; result: WorkspaceListResult };
  'sessions.refresh': { params: Record<string, never>; result: null };
  'sessions.get': { params: { id: string }; result: SessionView | null };
  'sessions.deleteTarget': { params: { id: string }; result: DeleteTargetResult };
  /** 작업 중인 에이전트 수(노출을 켠 에이전트만). 절전 방지의 '에이전트' 모드에 쓴다 */
  'status.summary': { params: Record<string, never>; result: { working: number } };
  'terminal.open': { params: { cols: number; rows: number }; result: TerminalInfo };
  /** 패키지 폴더에서 에이전트 CLI를 인자 없이 실행해 새 세션을 연다 */
  'terminal.startSession': { params: { packageId: string; agent: AgentId; cols: number; rows: number }; result: StartSessionResult };
  'terminal.resume': { params: { sessionId: string; cols: number; rows: number }; result: ResumeResult };
  'terminal.close': { params: { id: number; graceful: boolean }; result: null };
  'terminal.list': { params: Record<string, never>; result: TerminalInfo[] };
  'settings.get': { params: Record<string, never>; result: Settings };
  'settings.set': { params: { patch: DeepPartial<Settings> }; result: Settings };
  'agents.list': { params: Record<string, never>; result: AgentInfo[] };
  'shells.list': { params: Record<string, never>; result: ShellOption[] };
  'usage.get': { params: Record<string, never>; result: AgentUsage[] };
  /** 즉시 다시 조회한다. 요청 제한을 지키려고 직전 조회 후 1분 안에는 조회하지 않는다 */
  'usage.refresh': { params: Record<string, never>; result: AgentUsage[] };
  'accounts.list': { params: Record<string, never>; result: AccountView[] };
  'stats.get': { params: Record<string, never>; result: StatsView };
  /** 토큰 추적을 켠 에이전트의 로컬 기록을 다시 스캔한다. 끝나면 stats.changed */
  'stats.scan': { params: Record<string, never>; result: null };
}

/** 응답이 없는 알림(빈번한 터미널 입출력용) */
export interface Notifies {
  'terminal.write': { id: number; data: string };
  'terminal.resize': { id: number; cols: number; rows: number };
  /** 렌더러가 화면에 쓴 글자 수. Core의 출력 흐름 제어(백프레셔)에 쓴다 */
  'terminal.ack': { id: number; chars: number };
}

/** Core → UI 이벤트 */
export interface Events {
  'packages.changed': PackageInfo[];
  /** 세션 목록이 바뀌었다. UI는 sessions.list를 다시 요청한다 */
  'sessions.changed': Record<string, never>;
  'scan.progress': ScanProgress;
  'terminal.data': { id: number; data: string };
  'terminal.exit': { id: number; code: number };
  'terminal.updated': TerminalInfo;
  'settings.changed': Settings;
  'agent.attention': AgentAttention;
  'status.summary': { working: number };
  'usage.changed': AgentUsage[];
  'stats.changed': StatsView;
}

export type MethodName = keyof Methods;
export type NotifyName = keyof Notifies;
export type EventName = keyof Events;

export type Message =
  | { v: number; kind: 'req'; id: number; method: string; params: unknown }
  | { v: number; kind: 'res'; id: number; ok: true; result: unknown }
  | { v: number; kind: 'res'; id: number; ok: false; error: string }
  | { v: number; kind: 'notify'; method: string; params: unknown }
  | { v: number; kind: 'evt'; name: string; payload: unknown };

/** 전송 계층. 지금은 MessagePort, 데몬 전환 시 이름 있는 파이프/유닉스 소켓으로 교체한다 */
export interface Transport {
  send(msg: Message): void;
  onMessage(cb: (msg: Message) => void): void;
  onClose(cb: () => void): void;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
