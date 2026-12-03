import { describe, expect, it } from 'vitest';
import type { SessionView } from '../src/shared/protocol';
import { activeFoldKeys, branchKey, clearOverrides, isActiveSession, isOpen, packageKey } from '../src/renderer/src/fold';

const sess = (p: Partial<SessionView>): SessionView => ({
  id: 'x', agent: 'claude', packageId: 'pk1', startCwd: '', title: '', firstPrompt: '', turnCount: 0,
  lastActivityAt: 0, runtime: 'stopped', external: false, ...p,
});

describe('활성 세션 판정', () => {
  it.each(['working', 'idle', 'waiting'] as const)('%s는 활성', (runtime) => {
    expect(isActiveSession(sess({ runtime }))).toBe(true);
  });
  it('stopped는 비활성', () => expect(isActiveSession(sess({ runtime: 'stopped' }))).toBe(false));
  it('unknown은 탭이 없으면 비활성, 탭이 있으면 활성', () => {
    expect(isActiveSession(sess({ runtime: 'unknown' }))).toBe(false);
    expect(isActiveSession(sess({ runtime: 'unknown', terminalId: 3 }))).toBe(true);
  });
});

describe('활성 접기 키', () => {
  it('활성 세션의 패키지와 브랜치 키를 모으고, 비활성 세션은 무시한다', () => {
    const keys = activeFoldKeys([
      sess({ runtime: 'working', branch: 'main' }),
      sess({ runtime: 'stopped', branch: 'dev' }),
      sess({ runtime: 'idle', packageId: 'pk2' }),
    ]);
    expect([...keys].sort()).toEqual([branchKey('pk1', 'main'), packageKey('pk1'), packageKey('pk2')].sort());
  });
});

describe('펼침 판정', () => {
  it('사용자 지정이 없으면 활성 여부를 따른다', () => {
    expect(isOpen(undefined, false)).toBe(false);
    expect(isOpen(undefined, true)).toBe(true);
  });
  it('사용자 지정이 있으면 활성 여부보다 우선한다', () => {
    expect(isOpen(true, false)).toBe(true);
    expect(isOpen(false, true)).toBe(false);
  });
});

describe('사용자 지정 해제', () => {
  it('해당 키만 지우고 원본은 바꾸지 않는다', () => {
    const src = new Map([['a', false], ['b', true]]);
    const next = clearOverrides(src, ['a', 'c']);
    expect([...next]).toEqual([['b', true]]);
    expect(src.size).toBe(2);
  });
  it('지울 것이 없으면 같은 Map을 돌려준다', () => {
    const src = new Map([['a', false]]);
    expect(clearOverrides(src, ['z'])).toBe(src);
  });
});
