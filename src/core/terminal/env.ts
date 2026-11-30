/**
 * PTY에 넘길 환경변수에서 "이전 세션 표식"을 제거한다 (03-architecture A9, 04-spike-results 6.4).
 * 앱이 Claude Code나 다른 터미널 앱 안에서 실행되면 이 표식이 상속되어,
 * 새로 띄운 claude가 기록 저장을 끄고 실행되고 상태 기록도 만들지 않는다.
 * CLAUDE_CONFIG_DIR, CLAUDE_EFFORT처럼 사용자가 의도해 둔 설정은 지우지 않는다.
 */
const MARKERS = new Set([
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  // 앱을 띄운 터미널의 표식
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  // Electron 개발 실행 시 상속되면 자식 Electron 앱이 오동작한다
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
]);
const MARKER_PREFIXES = ['ORCA_'];

export function sanitizeEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase(); // Windows 환경변수 이름은 대소문자를 가리지 않는다
    if (MARKERS.has(upper) || MARKER_PREFIXES.some((p) => upper.startsWith(p))) continue;
    out[k] = v;
  }
  out.COLORTERM = 'truecolor';
  return out;
}
