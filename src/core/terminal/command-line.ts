import type { ShellKind } from '../platform';

const SAFE = /^[A-Za-z0-9_.:\\/@=+-]+$/;
const SAFE_POSIX = /^[A-Za-z0-9_.:/@=+-]+$/;

/**
 * 어댑터가 준 실행 파일과 인자 배열을 셸에 입력할 한 줄로 만든다.
 * 문자열을 이어 붙이지 않고 셸 종류별 인용 규칙을 적용한다 (03-architecture 8장).
 */
export function buildCommandLine(kind: ShellKind, file: string, args: string[]): string {
  if (kind === 'powershell') {
    const q = (s: string) => (SAFE.test(s) ? s : `'${s.replace(/'/g, "''")}'`);
    // 인용된 경로는 호출 연산자(&)가 있어야 실행된다
    return [SAFE.test(file) ? file : `& ${q(file)}`, ...args.map(q)].join(' ');
  }
  if (kind === 'cmd') {
    const q = (s: string) => (SAFE.test(s) ? s : `"${s.replace(/"/g, '""')}"`);
    return [q(file), ...args.map(q)].join(' ');
  }
  // POSIX 셸은 역슬래시를 이스케이프로 해석하므로 인용 없이 둘 수 있는 문자에서 뺀다
  const q = (s: string) => (SAFE_POSIX.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
  return [q(file), ...args.map(q)].join(' ');
}
