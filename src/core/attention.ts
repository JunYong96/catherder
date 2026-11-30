import type { LiveSession } from './agents/types';

/**
 * 상태 변화가 알림 대상인지 판정한다 (F5-3).
 * - 작업 중 → 대기: 작업 완료
 * - 그 밖의 상태 → 입력/선택 필요: 입력 필요
 * 처음 본 세션(prev 없음)은 기준점만 잡고 알리지 않는다.
 */
export function attentionKind(prev: LiveSession['status'] | undefined, cur: LiveSession['status']): 'done' | 'input' | undefined {
  if (!prev || prev === cur) return undefined;
  if (cur === 'waiting') return 'input';
  if (prev === 'busy' && cur === 'idle') return 'done';
  return undefined;
}
