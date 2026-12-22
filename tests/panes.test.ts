import { describe, expect, it } from 'vitest';
import { add, cycle, move, place, remove, select, shownTab, split, unsplit, type Layout } from '../src/renderer/src/panes';
import type { TabState } from '../src/renderer/src/store';

const tab = (id: number): TabState => ({ id, title: `t${id}`, cwd: '', agentRunning: false, shellName: 'pwsh', pane: 0 });
const layout = (...ids: number[]): Layout => ({ tabs: ids.map(tab), activeTab: ids[0] });
const panes = (l: Layout) => [0, 1].map((p) => l.tabs.filter((t) => t.pane === p).map((t) => t.id));

describe('분할', () => {
  it('고른 탭을 둘째 영역으로 옮기고 포커스를 준다', () => {
    const l = split(layout(1, 2, 3), 1, 'row');
    expect(panes(l)).toEqual([[2, 3], [1]]);
    expect(l).toMatchObject({ split: 'row', activeTab: 1, otherTab: 2 });
  });
  it('보고 있지 않은 탭으로 나누면 보던 탭은 첫 영역에 남는다', () => {
    expect(split(layout(1, 2), 2, 'column')).toMatchObject({ activeTab: 2, otherTab: 1 });
  });
  it('탭이 하나면 나누지 않는다', () => expect(split(layout(1), 1, 'row').split).toBeUndefined());
  it('이미 나뉘어 있으면 방향만 바꾼다', () => {
    const l = split(layout(1, 2), 2, 'row');
    expect(split(l, 1, 'column')).toEqual({ ...l, split: 'column' });
  });
});

describe('끌어다 놓기', () => {
  // 영역 0: 1, 2 (1이 보임) / 영역 1: 3 (포커스)
  const base = split(layout(1, 2, 3), 3, 'row');

  it('같은 영역 안에서 순서를 바꾼다', () => {
    const l = place(base, 2, 0, 1);
    expect(panes(l)).toEqual([[2, 1], [3]]);
    expect(l).toMatchObject({ activeTab: 2, otherTab: 3 });
  });
  it('before가 없으면 맨 뒤에 놓는다', () => expect(panes(place(layout(1, 2, 3), 1, 0))).toEqual([[2, 3, 1], []]));
  it('다른 영역의 지정한 자리에 놓는다', () => {
    const l = place(base, 2, 1, 3);
    expect(panes(l)).toEqual([[1], [2, 3]]);
    expect(l).toMatchObject({ activeTab: 2, otherTab: 1 });
  });
  it('제자리에 놓으면 순서가 그대로다', () => expect(panes(place(base, 2, 0, 2))).toEqual([[1, 2], [3]]));
  it('왼쪽·위에 놓아 나누면 끌어온 탭이 첫 영역에 간다', () => {
    const l = split(layout(1, 2, 3), 2, 'row', 0);
    expect(panes(l)).toEqual([[2], [1, 3]]);
    expect(l).toMatchObject({ activeTab: 2, otherTab: 1 });
  });
});

describe('분할 상태의 탭 조작', () => {
  // 영역 0: 1, 2 (1이 보임) / 영역 1: 3 (포커스)
  const base = split(layout(1, 2, 3), 3, 'row');

  it('다른 영역의 탭을 고르면 포커스가 옮겨 간다', () => {
    const l = select(base, 2);
    expect(l).toMatchObject({ activeTab: 2, otherTab: 3 });
    expect(shownTab(l, 1)).toBe(3);
  });
  it('새 탭은 포커스 영역에 생긴다', () => {
    const l = add(base, tab(4));
    expect(panes(l)).toEqual([[1, 2], [3, 4]]);
    expect(l).toMatchObject({ activeTab: 4, otherTab: 1 });
  });
  it('지정한 영역에 새 탭을 만들 수 있다', () => {
    const l = add(base, tab(4), 0);
    expect(panes(l)).toEqual([[1, 2, 4], [3]]);
    expect(l).toMatchObject({ activeTab: 4, otherTab: 3 });
  });
  it('Ctrl+Tab은 포커스 영역 안에서만 돈다', () => {
    expect(cycle(base, 1).activeTab).toBe(3);
    expect(cycle(select(base, 1), 1)).toMatchObject({ activeTab: 2, otherTab: 3 });
  });
  it('보이는 탭을 닫으면 같은 영역의 이웃 탭이 보인다', () => {
    expect(remove(base, 1)).toMatchObject({ activeTab: 3, otherTab: 2, split: 'row' });
  });
  it('영역의 마지막 탭을 닫으면 합친다', () => {
    const l = remove(base, 3);
    expect(l).toMatchObject({ activeTab: 1, split: undefined, otherTab: undefined });
    expect(panes(l)).toEqual([[1, 2], []]);
  });
  it('탭을 다른 영역으로 옮긴다', () => {
    const l = move(base, 1);
    expect(panes(l)).toEqual([[2], [3, 1]]);
    expect(l).toMatchObject({ activeTab: 1, otherTab: 2 });
  });
  it('영역의 마지막 탭을 옮기면 합친다', () => {
    const l = move(base, 3);
    expect(panes(l)).toEqual([[1, 2, 3], []]);
    expect(l).toMatchObject({ activeTab: 3, split: undefined });
  });
  it('분할 해제는 보던 탭을 그대로 둔다', () => {
    expect(unsplit(base)).toMatchObject({ activeTab: 3, split: undefined });
  });
});
