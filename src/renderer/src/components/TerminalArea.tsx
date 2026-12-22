import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { addPackageFlow, closeTab, dropSplit, dropTab, moveTab, newTerminal, openTerminalLink, selectTab, splitTab, unsplitTabs, updateSettings } from '../actions';
import { useT } from '../i18n';
import { AgentIcon, Icon, Logo } from '../icons';
import type { Pane, SplitDir } from '../panes';
import { useStore, type TabState } from '../store';
import { attachWebgl, createTerminal, detachWebgl, fitTerminal, focusTerminal, openTerminal } from '../terminals';

const MOD = window.catherder.platform === 'darwin' ? 'Cmd' : 'Ctrl';

/** xterm 컨테이너를 붙여 두는 자리. 탭을 바꿔도 터미널 내용이 유지되도록 숨기기만 한다 */
function TerminalPane({ tab, visible, focused, area, split }: { tab: TabState; visible: boolean; focused: boolean; area: string; split?: SplitDir }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = createTerminal(tab.id, (kind, text) => void openTerminalLink(tab.id, kind, text));
    ref.current?.appendChild(host);
    openTerminal(tab.id);
  }, [tab.id]);
  // 패널 폭·창 크기·분할 비율이 바뀌면 터미널 크기를 맞춘다(숨긴 탭은 fitTerminal이 건너뛴다)
  useEffect(() => {
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitTerminal(tab.id));
    });
    ro.observe(ref.current!);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [tab.id]);
  useEffect(() => {
    if (!visible) {
      detachWebgl(tab.id); // 숨긴 탭은 WebGL 컨텍스트를 반납한다
      return;
    }
    fitTerminal(tab.id);
    attachWebgl(tab.id);
  }, [visible, tab.id]);
  // 분할·이동으로 자리가 바뀌면 메뉴로 옮겨 간 포커스를 되돌린다
  useEffect(() => {
    if (focused) focusTerminal(tab.id);
  }, [focused, area, split, tab.id]);
  return <div className="term-pane" ref={ref} hidden={!visible} style={{ gridArea: area }} onFocus={() => selectTab(tab.id)} />;
}

interface MenuAt {
  id: number;
  x: number;
  y: number;
}

/** 탭 우클릭 메뉴: 분할, 이동, 배치 방향, 분할 해제 */
function TabMenu({ at, split, onClose }: { at: MenuAt; split?: SplitDir; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const item = (label: string, run: () => void) => (
    <button role="menuitem" onClick={() => { onClose(); run(); }}>{label}</button>
  );
  return (
    <div className="menu tab-menu" role="menu" ref={ref} style={{ left: Math.min(at.x, window.innerWidth - 190), top: at.y }}>
      {!split && item(`${t('splitRight')} (${MOD}+Shift+E)`, () => void splitTab('row', at.id))}
      {!split && item(`${t('splitDown')} (${MOD}+Shift+O)`, () => void splitTab('column', at.id))}
      {split && item(t('moveToOther'), () => moveTab(at.id))}
      {split === 'column' && item(`${t('layoutRow')} (${MOD}+Shift+E)`, () => void splitTab('row', at.id))}
      {split === 'row' && item(`${t('layoutColumn')} (${MOD}+Shift+O)`, () => void splitTab('column', at.id))}
      {split && item(t('unsplit'), unsplitTabs)}
    </div>
  );
}

/** 탭 끌기 전용 형식. 글자나 파일 끌기는 받지 않는다 */
const TAB_DRAG = 'application/x-catherder-tab';
const isTabDrag = (e: DragEvent) => e.dataTransfer.types.includes(TAB_DRAG);

interface TabBarProps {
  pane: Pane;
  shown?: number;
  focused: boolean;
  onMenu: (at: MenuAt) => void;
  dragging?: number;
  onDrag: (id: number | undefined) => void;
}

function TabBar({ pane, shown, focused, onMenu, dragging, onDrag }: TabBarProps) {
  const t = useT();
  const tabs = useStore((s) => s.tabs);
  const list = tabs.filter((tab) => tab.pane === pane);
  /** 놓일 자리: 그 탭의 앞. 'end'는 맨 뒤 */
  const [over, setOver] = useState<number | 'end'>();
  useEffect(() => setOver(undefined), [dragging]);
  const spot = (e: DragEvent<HTMLDivElement>): number | 'end' => {
    const els = [...e.currentTarget.querySelectorAll('.tab')];
    const i = els.findIndex((el) => {
      const r = el.getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    });
    return list[i]?.id ?? 'end';
  };
  return (
    <div className={`tabs ${focused ? 'focused' : ''}`} role="tablist" style={{ gridArea: `bar${pane}` }}
      onDragOver={(e) => {
        if (dragging === undefined || !isTabDrag(e)) return;
        e.preventDefault();
        setOver(spot(e));
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(undefined)}
      onDrop={(e) => {
        if (dragging === undefined || !isTabDrag(e)) return;
        e.preventDefault();
        const at = spot(e);
        onDrag(undefined);
        dropTab(dragging, pane, at === 'end' ? undefined : at);
      }}>
      {list.map((tab) => (
        <div key={tab.id} role="tab" aria-selected={tab.id === shown} className={`tab ${tab.id === shown ? 'active' : ''} ${tab.closing ? 'closing' : ''} ${over === tab.id ? 'drop-before' : ''}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(TAB_DRAG, String(tab.id));
            e.dataTransfer.effectAllowed = 'move';
            // 끌기를 시작하는 순간 DOM을 바꾸면 Chromium이 끌기를 취소할 수 있어 다음 틱에 알린다
            setTimeout(() => onDrag(tab.id));
          }}
          onDragEnd={() => onDrag(undefined)}
          title={tab.title} onMouseDown={(e) => e.button === 1 && (e.preventDefault(), void closeTab(tab.id))} onClick={() => selectTab(tab.id)}
          onContextMenu={(e) => { e.preventDefault(); onMenu({ id: tab.id, x: e.clientX, y: e.clientY }); }}>
          {tab.agent && <AgentIcon agent={tab.agent} />}
          <span className="tab-title">{tab.closing ? t('closing') : ''}{tab.title}</span>
          <button className="x" title={t('closeTab', { key: `${MOD}+Shift+W` })} onClick={(e) => { e.stopPropagation(); void closeTab(tab.id); }}><Icon name="x" /></button>
        </div>
      ))}
      <button className={`addtab ${over === 'end' ? 'drop-before' : ''}`} title={t('newTab', { key: `${MOD}+Shift+T` })} onClick={() => void newTerminal(pane)}><Icon name="plus" /></button>
    </div>
  );
}

type Edge = 'left' | 'right' | 'top' | 'bottom';

/**
 * 탭을 끄는 동안 터미널 위를 덮는 놓기 영역.
 * 나누기 전에는 가장자리(30%)에 놓으면 그쪽으로 나누고, 나눈 뒤에는 다른 영역에 놓으면 옮긴다.
 */
function DropZone({ pane, split, dragging, onDrag }: { pane: Pane; split?: SplitDir; dragging: number; onDrag: (id: undefined) => void }) {
  const [hint, setHint] = useState<Edge | 'all'>();
  const spot = (e: DragEvent): Edge | 'all' | undefined => {
    if (split) return 'all';
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const distance: [Edge, number][] = [['left', x], ['right', 1 - x], ['top', y], ['bottom', 1 - y]];
    const [edge, d] = distance.sort((a, b) => a[1] - b[1])[0];
    return d < 0.3 ? edge : undefined;
  };
  return (
    <div className="drop-zone" style={{ gridArea: `body${pane}` }}
      onDragOver={(e) => {
        if (!isTabDrag(e)) return;
        const at = spot(e);
        setHint(at);
        if (at) e.preventDefault();
      }}
      onDragLeave={() => setHint(undefined)}
      onDrop={(e) => {
        const at = spot(e);
        if (!at || !isTabDrag(e)) return;
        e.preventDefault();
        onDrag(undefined);
        if (at === 'all') dropTab(dragging, pane);
        else dropSplit(dragging, at === 'left' || at === 'right' ? 'row' : 'column', at === 'left' || at === 'top' ? 0 : 1);
      }}>
      {hint && <div className={`drop-hint ${hint}`} />}
    </div>
  );
}

/** 분할선 폭(px)과 영역의 최소 크기(px) */
const DIVIDER = 5;
const MIN_PANE = { row: 240, column: 80 } as const;

/** 분할선 드래그로 첫 영역의 비율(%)을 정한다. 더블클릭하면 반반(0) */
function Divider({ split, onDrag }: { split: SplitDir; onDrag: (ratio: number | undefined) => void }) {
  const t = useT();
  const ratio = useRef<number | null>(null);
  const dragging = useRef(false);

  const save = async (splitRatio: number) => {
    await updateSettings({ layout: { splitRatio } });
    onDrag(undefined);
  };
  const end = (el: HTMLElement) => {
    dragging.current = false;
    el.classList.remove('drag');
    document.body.classList.remove('resizing', 'resizing-row');
    if (ratio.current !== null) void save(ratio.current);
    ratio.current = null;
  };

  return (
    <div
      className="divider"
      role="separator"
      aria-orientation={split === 'row' ? 'vertical' : 'horizontal'}
      title={t('splitDividerTip')}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        e.currentTarget.classList.add('drag');
        document.body.classList.add(split === 'row' ? 'resizing' : 'resizing-row');
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        const area = e.currentTarget.parentElement!;
        const rect = area.getBoundingClientRect();
        const bar = parseFloat(getComputedStyle(area).getPropertyValue('--bar-h'));
        // 상하 분할은 두 영역의 탭 줄을 뺀 높이를 나눈다
        const size = split === 'row' ? rect.width - DIVIDER : rect.height - DIVIDER - 2 * bar;
        const pos = split === 'row' ? e.clientX - rect.left : e.clientY - rect.top - bar;
        const min = Math.min(MIN_PANE[split] / size, 0.5);
        ratio.current = Math.round(Math.max(min, Math.min(1 - min, pos / size)) * 100);
        onDrag(ratio.current);
      }}
      onPointerUp={(e) => end(e.currentTarget)}
      onPointerCancel={(e) => end(e.currentTarget)}
      onDoubleClick={() => void save(0)}
    />
  );
}

/** 분할 방향과 첫 영역 비율에 따른 grid 열·행 크기 */
function gridSize(split: SplitDir | undefined, ratio: number): CSSProperties {
  // 저장한 비율이 좌우·상하에 함께 쓰이고 창 크기도 바뀌므로, 최소 크기는 grid에서 지킨다(자리가 모자라면 반씩)
  const min = split === 'column' ? `min(${MIN_PANE.column}px, 30%)` : `min(${MIN_PANE.row}px, calc(50% - ${DIVIDER}px))`;
  const first = `minmax(${min}, ${ratio}fr)`;
  const second = `minmax(${min}, ${100 - ratio}fr)`;
  const body = 'var(--bar-h) minmax(0, 1fr)';
  if (split === 'row') return { gridTemplateColumns: `${first} ${DIVIDER}px ${second}`, gridTemplateRows: body };
  if (split === 'column') return { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: `var(--bar-h) ${first} ${DIVIDER}px var(--bar-h) ${second}` };
  return { gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: body };
}

function StartView() {
  const t = useT();
  return (
    <div className="term start-view">
      <div className="start">
        <Logo size="huge" />
        <div className="start-title">CatHerder</div>
        <div className="start-sub">{t('startDesc')}</div>
        <div className="start-btns">
          <button className="btn" onClick={() => void newTerminal()}><Icon name="terminal" /> {t('openTerminal')}</button>
          <button className="btn" onClick={() => void addPackageFlow()}><Icon name="folder-plus" /> {t('addPackage')}</button>
        </div>
      </div>
    </div>
  );
}

export function TerminalArea() {
  const tabs = useStore((s) => s.tabs);
  const activeTab = useStore((s) => s.activeTab);
  const otherTab = useStore((s) => s.otherTab);
  const split = useStore((s) => s.split);
  const saved = useStore((s) => s.settings?.layout.splitRatio ?? 0);
  const [drag, setDrag] = useState<number>();
  const [menu, setMenu] = useState<MenuAt>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const [dragId, setDragId] = useState<number>();
  // 끄는 중에 셸이 끝나 탭이 사라지면 dragend가 오지 않으므로 목록으로 확인한다
  const dragged = tabs.find((tab) => tab.id === dragId);
  // 나눈 상태에서는 반대편 영역만, 나누기 전에는 탭이 둘 이상일 때만 놓을 수 있다
  const zones: Pane[] = !dragged ? [] : split ? [dragged.pane === 0 ? 1 : 0] : tabs.length > 1 ? [0] : [];
  const focused: Pane = tabs.find((tab) => tab.id === activeTab)?.pane ?? 0;
  const bar = (pane: Pane) => (
    <TabBar pane={pane} shown={pane === focused ? activeTab : otherTab} focused={pane === focused} onMenu={setMenu} dragging={dragged?.id} onDrag={setDragId} />
  );

  return (
    <main className="center">
      <div className={`panes ${split ? `split-${split}` : ''}`} style={gridSize(split, drag ?? (saved || 50))}>
        {bar(0)}
        {split && bar(1)}
        {split && <Divider split={split} onDrag={setDrag} />}
        {/* 탭을 옮겨 목록 순서가 바뀌어도 터미널 DOM은 움직이지 않게 만든 순서(id)로 그린다 */}
        {[...tabs].sort((a, b) => a.id - b.id).map((tab) => (
          <TerminalPane key={tab.id} tab={tab} visible={tab.id === activeTab || tab.id === otherTab}
            focused={tab.id === activeTab} area={`body${tab.pane}`} split={split} />
        ))}
        {zones.map((pane) => <DropZone key={pane} pane={pane} split={split} dragging={dragged!.id} onDrag={setDragId} />)}
        {!tabs.length && <StartView />}
      </div>
      {menu && <TabMenu at={menu} split={split} onClose={closeMenu} />}
    </main>
  );
}
