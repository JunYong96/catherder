import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

/**
 * Claude 설정 폴더 하나 = 계정 하나 (02-tech-verification 7.4·7.5).
 * 3차는 폴더 하나만 쓴다. 계정 전환을 붙일 때는 이 값을 여러 개 만들어 어댑터·사용량·집계에 넘긴다.
 */
export interface ClaudeHome {
  /** projects/, sessions/, .credentials.json 이 있는 폴더 */
  root: string;
  /** 계정 정보(oauthAccount)와 사용량 캐시가 있는 설정 파일 */
  configFile: string;
  /** 로그인 토큰. 읽기만 하고 절대 쓰지 않는다 */
  credentialsFile: string;
  /** macOS 키체인에서 로그인 정보를 담은 항목의 서비스 이름 */
  keychainService: string;
}

/**
 * CLAUDE_CONFIG_DIR이 있으면 그 폴더 안에 모두 있고, 없으면 ~/.claude 와 ~/.claude.json 을 쓴다.
 * macOS는 토큰을 키체인에 둔다. CLAUDE_CONFIG_DIR을 쓰면 항목 이름에 폴더 경로의 해시가 붙는다.
 */
export function defaultClaudeHome(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): ClaudeHome {
  const dir = env.CLAUDE_CONFIG_DIR;
  const root = dir || path.join(home, '.claude');
  return {
    root,
    configFile: dir ? path.join(dir, '.claude.json') : path.join(home, '.claude.json'),
    credentialsFile: path.join(root, '.credentials.json'),
    keychainService: dir ? `Claude Code-credentials-${createHash('sha256').update(dir.normalize('NFC')).digest('hex').slice(0, 8)}` : 'Claude Code-credentials',
  };
}
