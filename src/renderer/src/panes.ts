/**
 * 터미널 영역 분할(최대 2개)의 상태 계산.
 * 포커스 영역은 따로 저장하지 않는다: activeTab이 속한 영역이 포커스 영역이고, otherTab은 다른 영역에 보이는 탭이다.
 */
import type { TabState } from './store';

export type Pane = 0 | 1;
/** row=좌우, column=상하 */
export type SplitDir = 'row' | 'column';

export interface Layout {
  tabs: TabState[];
  activeTab?: number;
  /** 분할 중일 때만 있다 */
  otherTab?: number;
  split?: SplitDir;
}

const find = (l: Layout, id: number | undefined) => l.tabs.find((t) => t.id === id);
const inPane = (tabs: TabState[], pane: Pane) => tabs.filter((t) => t.pane === pane);

/** 목록에서 id가 빠진 자리를 이어받을 탭: 같은 영역의 다음 탭, 없으면 이전 탭 */
function neighbor(tabs: TabState[], pane: Pane, id: number): number | undefined {
  const list = inPane(tabs, pane);
  const i = list.findIndex((t) => t.id === id);
  return (list[i + 1] ?? list[i - 1])?.id;
}

export const focusedPane = (l: Layout): Pane => find(l, l.activeTab)?.pane ?? 0;

/** 영역에 지금 보이는 탭 */
export const shownTab = (l: Layout, pane: Pane): number | undefined => (pane === focusedPane(l) ? l.activeTab : l.otherTab);

/** 탭을 보이게 하고 그 영역에 포커스를 준다 */
export function select(l: Layout, id: number): Layout {
  const tab = find(l, id);
  if (!tab || id === l.activeTab) return l;
  return { ...l, activeTab: id, otherTab: tab.pane === focusedPane(l) ? l.otherTab : l.activeTab };
}

export function add(l: Layout, tab: Omit<TabState, 'pane'>, pane: Pane = focusedPane(l)): Layout {
  if (find(l, tab.id)) return select(l, tab.id);
  const next = { ...l, tabs: [...l.tabs, { ...tab, pane: l.split ? pane : 0 }] };
  return select(next, tab.id);
}

export function unsplit(l: Layout): Layout {
  return { tabs: l.tabs.map((t) => ({ ...t, pane: 0 })), activeTab: l.activeTab, otherTab: undefined, split: undefined };
}

/** 탭을 없앤다. 영역이 비면 분할을 해제한다 */
export function remove(l: Layout, id: number): Layout {
  const tab = find(l, id);
  if (!tab) return l;
  const tabs = l.tabs.filter((t) => t.id !== id);
  const heir = neighbor(l.tabs, tab.pane, id);
  if (l.split && heir === undefined) {
    return unsplit({ ...l, tabs, activeTab: l.activeTab === id ? l.otherTab : l.activeTab });
  }
  return {
    ...l,
    tabs,
    activeTab: l.activeTab === id ? heir : l.activeTab,
    otherTab: l.otherTab === id ? heir : l.otherTab,
  };
}

/**
 * 탭을 pane 영역의 before 탭 앞(없으면 맨 뒤)에 놓고 따라간다. 순서 바꾸기와 영역 이동에 함께 쓴다.
 * 원래 영역이 비면 분할을 해제한다.
 */
export function place(l: Layout, id: number, pane: Pane, before?: number): Layout {
  const tab = find(l, id);
  if (!tab) return l;
  if (before === id) return select(l, id);
  const from = tab.pane;
  const to = l.split ? pane : from;
  const tabs = l.tabs.filter((t) => t.id !== id);
  const at = tabs.findIndex((t) => t.id === before);
  tabs.splice(at < 0 ? tabs.length : at, 0, { ...tab, pane: to });
  if (to === from) return select({ ...l, tabs }, id);
  const shown = shownTab(l, from);
  const left = shown === id ? neighbor(l.tabs, from, id) : shown;
  if (left === undefined) return unsplit({ ...l, tabs, activeTab: id });
  return { ...l, tabs, activeTab: id, otherTab: left };
}

/** 탭을 다른 영역으로 옮긴다 */
export function move(l: Layout, id: number): Layout {
  const tab = find(l, id);
  return l.split && tab ? place(l, id, tab.pane === 0 ? 1 : 0) : l;
}

/**
 * 탭을 새 영역(side: 0=왼쪽·위, 1=오른쪽·아래)으로 옮기며 나눈다. 이미 나뉘어 있으면 방향만 바꾼다.
 * 탭이 하나뿐이면 나눌 수 없다(호출하는 쪽에서 새 터미널을 먼저 연다).
 */
export function split(l: Layout, id: number, dir: SplitDir, side: Pane = 1): Layout {
  if (l.split) return { ...l, split: dir };
  const tab = find(l, id);
  if (!tab || l.tabs.length < 2) return l;
  const stay = l.activeTab !== id ? l.activeTab : neighbor(l.tabs, 0, id);
  const rest: Pane = side === 0 ? 1 : 0;
  const tabs: TabState[] = [...l.tabs.filter((t) => t.id !== id).map((t) => ({ ...t, pane: rest })), { ...tab, pane: side }];
  return { tabs, activeTab: id, otherTab: stay, split: dir };
}

/** 포커스 영역 안에서 탭을 돌린다 */
export function cycle(l: Layout, dir: 1 | -1): Layout {
  const list = inPane(l.tabs, focusedPane(l));
  if (list.length < 2) return l;
  const i = list.findIndex((t) => t.id === l.activeTab);
  return { ...l, activeTab: list[(i + dir + list.length) % list.length].id };
}
