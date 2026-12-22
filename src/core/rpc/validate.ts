import { PANEL_WIDTH_MAX, ZOOM_MAX, ZOOM_MIN, type MethodName, type NotifyName } from '../../shared/protocol';

/** 값을 검사해 통과하면 그대로 돌려주고, 아니면 예외를 던진다 */
type Check = (v: unknown, at: string) => void;

const fail = (at: string, what: string): never => {
  throw new Error(`잘못된 요청: ${at}는 ${what}이어야 합니다`);
};
const str = (max = 4096): Check => (v, at) => {
  if (typeof v !== 'string' || v.length > max) fail(at, `${max}자 이하 문자열`);
};
const int = (min: number, max: number): Check => (v, at) => {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) fail(at, `${min}~${max} 정수`);
};
const bool: Check = (v, at) => {
  if (typeof v !== 'boolean') fail(at, '불리언');
};
const obj = (shape: Record<string, Check>, optional = false): Check => (v, at) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return fail(at, '객체');
  for (const [k, c] of Object.entries(shape)) {
    const val = (v as Record<string, unknown>)[k];
    if (optional && val === undefined) continue;
    c(val, `${at}.${k}`);
  }
};
const empty: Check = (v, at) => {
  if (v !== undefined && (v === null || typeof v !== 'object')) fail(at, '빈 객체');
};
const termSize = { cols: int(2, 1000), rows: int(2, 1000) };
const termId = int(1, Number.MAX_SAFE_INTEGER);

const oneOf = (...vals: string[]): Check => (v, at) => {
  if (!vals.includes(v as string)) fail(at, vals.map((x) => `'${x}'`).join(' 또는 '));
};

const settingsPatch = obj(
  {
    theme: oneOf('dark', 'light'),
    language: oneOf('ko', 'en'),
    zoom: int(ZOOM_MIN, ZOOM_MAX),
    notifications: obj({ enabled: bool, done: bool, input: bool, sound: oneOf('mute', 'system') }, true),
    sleep: oneOf('on', 'agent', 'off'),
    layout: obj({ leftWidth: int(0, PANEL_WIDTH_MAX), rightWidth: int(0, PANEL_WIDTH_MAX), leftHidden: bool, rightHidden: bool, splitRatio: int(0, 100) }, true),
    terminal: obj({ shellId: str(64), customPath: str(1024) }, true),
    agentVisible: obj({ claude: bool, codex: bool, gemini: bool }, true),
    workspacePath: str(1024),
    lastPickDir: str(1024),
    usage: obj({ serverQuery: bool }, true),
    tokenTracking: obj({ claude: bool, codex: bool, gemini: bool }, true),
    update: obj({ check: bool }, true),
  },
  true,
);

export const METHOD_SCHEMAS: Record<MethodName, Check> = {
  'app.hello': empty,
  'app.shutdown': empty,
  'packages.list': empty,
  'packages.add': obj({ path: str(1024) }),
  'packages.remove': obj({ id: str(64) }),
  'sessions.list': obj({ query: str(200) }),
  'workspace.list': obj({ query: str(200) }),
  'sessions.refresh': empty,
  'sessions.get': obj({ id: str(64) }),
  'sessions.deleteTarget': obj({ id: str(64) }),
  'status.summary': empty,
  'terminal.open': obj(termSize),
  'terminal.startSession': obj({ packageId: str(64), agent: oneOf('claude', 'codex', 'gemini'), ...termSize }),
  'terminal.resume': obj({ sessionId: str(64), ...termSize }),
  'terminal.close': obj({ id: termId, graceful: bool }),
  'terminal.list': empty,
  'settings.get': empty,
  'settings.set': obj({ patch: settingsPatch }),
  'agents.list': empty,
  'shells.list': empty,
  'usage.get': empty,
  'usage.refresh': empty,
  'accounts.list': empty,
  'stats.get': empty,
  'stats.scan': empty,
};

export const NOTIFY_SCHEMAS: Record<NotifyName, Check> = {
  'terminal.write': obj({ id: termId, data: str(1024 * 1024) }),
  'terminal.resize': obj({ id: termId, ...termSize }),
  'terminal.ack': obj({ id: termId, chars: int(0, Number.MAX_SAFE_INTEGER) }),
};
