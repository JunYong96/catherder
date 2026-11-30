import type { AgentId } from '../../shared/protocol';

export interface SessionFileRef {
  file: string;
  mtimeMs: number;
  size: number;
}

/** 어댑터가 세션 파일에서 뽑아 낸 공통 형식 */
export interface ParsedSession {
  id: string;
  /** 세션을 시작한 작업 디렉토리 (패키지 매칭 기준, F2-6) */
  startCwd: string;
  /** 마지막으로 기록된 브랜치. 'HEAD'(분리된 HEAD)는 undefined */
  branch?: string;
  title: string;
  firstPrompt: string;
  model?: string;
  /** 대화 턴 = 사람 메시지 + 에이전트 응답 */
  turnCount: number;
  lastActivityAt: number;
}

export interface LiveSession {
  sessionId: string;
  pid: number;
  /** waiting=입력/선택 필요(권한 확인 창 등) */
  status: 'busy' | 'idle' | 'waiting';
  cwd: string;
}

/** available=false: 실행 중 기록을 읽지 못함 → 화면에는 '상태 알 수 없음' (F2-8) */
export interface LiveStatus {
  available: boolean;
  sessions: LiveSession[];
}

/** 에이전트마다 다른 부분을 이 인터페이스 뒤로 모은다. Codex·Gemini는 실제 파일 확인 후 추가한다. */
export interface AgentAdapter {
  readonly id: AgentId;
  /** 셸에서 실행할 CLI 이름 (예: claude) */
  readonly cliName: string;
  /** PATH와 알려진 설치 위치에서 CLI를 찾는다 (F5-1-1) */
  detect(env: NodeJS.ProcessEnv): { installed: boolean; cliPath?: string; onPath: boolean };
  listSessionFiles(): Promise<SessionFileRef[]>;
  /** 세션으로 볼 수 없는 파일이면 null. 파일을 읽지 못하면 예외를 던진다(실패 건수에 포함) */
  parseSession(ref: SessionFileRef): Promise<ParsedSession | null>;
  /** 변경 감지 대상 폴더 */
  watchRoots(): string[];
  liveStatus(): Promise<LiveStatus>;
  /** 재개 명령의 인자 (CLI 이름 뒤에 붙는다) */
  resumeArgs(sessionId: string): string[];
}
