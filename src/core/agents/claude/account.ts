import fs from 'node:fs';
import type { AccountView } from '../../../shared/protocol';
import type { ClaudeHome } from './home';

/** 설정 파일을 읽는다. 없거나 깨졌으면 null */
export function readClaudeConfig(ch: ClaudeHome): Record<string, unknown> | null {
  try {
    const o = JSON.parse(fs.readFileSync(ch.configFile, 'utf8'));
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/**
 * 로그인 계정(읽기 전용, F5-1 결정). 설정 파일의 oauthAccount에서 신원 정보만 읽는다(토큰은 읽지 않음).
 * 로그인 기록이 없으면 email 등이 비어 있는 값을 돌려준다.
 */
export function readClaudeAccount(ch: ClaudeHome): AccountView {
  const a = readClaudeConfig(ch)?.oauthAccount as Record<string, unknown> | undefined;
  const view: AccountView = { agent: 'claude', configDir: ch.root };
  if (!a || typeof a !== 'object') return view;
  return {
    ...view,
    email: str(a.emailAddress),
    name: str(a.displayName) ?? str(a.fullName),
    organization: str(a.organizationName),
    organizationType: str(a.organizationType),
    seatTier: str(a.seatTier),
    rateLimitTier: str(a.userRateLimitTier) ?? str(a.organizationRateLimitTier),
  };
}

/** 사용량 캐시가 같은 계정의 것인지 가리는 데 쓴다 */
export function readClaudeAccountUuid(config: Record<string, unknown> | null): string | undefined {
  return str((config?.oauthAccount as Record<string, unknown> | undefined)?.accountUuid);
}
