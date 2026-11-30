import type { ShellOption } from '../../shared/protocol';

/** 셸에 명령을 입력할 때 인용 규칙이 다른 셸 계열 */
export type ShellKind = 'powershell' | 'cmd' | 'posix';

/**
 * OS마다 다른 동작을 모아 둔 인터페이스. Core의 나머지 코드는 이것만 본다.
 * macOS를 지원할 때는 이 인터페이스의 구현(posix.ts)만 검증·보완하면 된다.
 */
export interface Platform {
  readonly id: NodeJS.Platform;
  /** 이 PC에서 쓸 수 있는 셸 목록. 첫 항목이 OS 기본 셸이다 */
  listShells(): ShellOption[];
  /** 셸 실행 인자 (예: PowerShell -NoLogo, zsh -l) */
  shellArgs(shellPath: string): string[];
  shellKind(shellPath: string): ShellKind;
  /** 터미널에 넘길 로그인 셸 환경변수 (F1-6). macOS는 Finder 실행 시 PATH가 달라 로그인 셸에서 읽는다 */
  loginEnv(): Promise<NodeJS.ProcessEnv>;
  /** PATH에서 실행 파일을 찾는다 */
  findExecutable(name: string, env: NodeJS.ProcessEnv): string | undefined;
  /** 모든 프로세스의 pid → 부모 pid. 에이전트가 어느 터미널 탭에서 실행 중인지 가릴 때 쓴다 */
  parentPids(): Promise<Map<number, number>>;
  /** 경로 비교용 정규화 (미결 24) */
  normalizePath(p: string): string;
}
