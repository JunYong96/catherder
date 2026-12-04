import type { SessionSummary } from '../../shared/protocol';

/** 실행 중이거나 앱 탭으로 열려 있는 세션. 상태를 읽지 못한 세션(unknown)은 탭이 없으면 활성으로 보지 않는다 */
export const isActiveSession = (s: Pick<SessionSummary, 'runtime' | 'terminalId'>): boolean =>
  s.runtime === 'working' || s.runtime === 'idle' || s.runtime === 'waiting' || s.terminalId !== undefined;

/** 좌측 상단 "사용 중인 세션" 목록: 활성 세션만, 작업 중인 세션을 먼저, 같은 부류끼리는 최근 활동순 */
export function activeSessions<T extends Pick<SessionSummary, 'runtime' | 'terminalId' | 'lastActivityAt'>>(sessions: readonly T[]): T[] {
  const rank = (s: T) => (s.runtime === 'working' ? 0 : 1);
  return sessions.filter(isActiveSession).sort((a, b) => rank(a) - rank(b) || b.lastActivityAt - a.lastActivityAt);
}

export const packageKey =(packageId: string): string => `p:${packageId}`;
export const branchKey = (packageId: string, branch: string): string => `b:${packageId}|${branch}`;

/** 활성 세션을 가진 패키지·브랜치의 접기 키. 브랜치 기록이 없는 세션은 패키지만 해당한다 */
export function activeFoldKeys(sessions: readonly SessionSummary[]): Set<string> {
  const keys = new Set<string>();
  for (const s of sessions) {
    if (!isActiveSession(s)) continue;
    keys.add(packageKey(s.packageId));
    if (s.branch) keys.add(branchKey(s.packageId, s.branch));
  }
  return keys;
}

/** 사용자가 직접 정한 상태가 있으면 그것을, 없으면 활성 세션이 있을 때만 펼친다 */
export const isOpen = (override: boolean | undefined, active: boolean): boolean => override ?? active;

/** 새로 활성이 된 키의 사용자 지정을 지운다. 지울 것이 없으면 같은 Map을 돌려준다 */
export function clearOverrides(overrides: ReadonlyMap<string, boolean>, keys: Iterable<string>): ReadonlyMap<string, boolean> {
  let next: Map<string, boolean> | undefined;
  for (const k of keys) {
    if (!overrides.has(k)) continue;
    next ??= new Map(overrides);
    next.delete(k);
  }
  return next ?? overrides;
}
