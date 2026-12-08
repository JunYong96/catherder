import { useEffect, useLayoutEffect, useRef } from 'react';
import { addPackageFlow, closeTab, newTerminal, openTerminalLink, selectTab } from '../actions';
import { useT } from '../i18n';
import { AgentIcon, Icon, Logo } from '../icons';
import { useStore, type TabState } from '../store';
import { attachWebgl, createTerminal, detachWebgl, fitTerminal, focusTerminal, openTerminal } from '../terminals';

const MOD = window.catherder.platform === 'darwin' ? 'Cmd' : 'Ctrl';

/** xterm 컨테이너를 붙여 두는 자리. 탭을 바꿔도 터미널 내용이 유지되도록 숨기기만 한다 */
function TerminalPane({ tab, active }: { tab: TabState; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = createTerminal(tab.id, (kind, text) => void openTerminalLink(tab.id, kind, text));
    ref.current?.appendChild(host);
    openTerminal(tab.id);
  }, [tab.id]);
  useEffect(() => {
    if (!active) {
      detachWebgl(tab.id); // 숨긴 탭은 WebGL 컨텍스트를 반납한다
      return;
    }
    fitTerminal(tab.id);
    attachWebgl(tab.id);
    focusTerminal(tab.id);
  }, [active, tab.id]);
  return <div className="term-pane" ref={ref} hidden={!active} />;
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
  const t = useT();
  const tabs = useStore((s) => s.tabs);
  const activeTab = useStore((s) => s.activeTab);
  const areaRef = useRef<HTMLDivElement>(null);

  // 패널 폭·창 크기가 바뀌면 보이는 터미널 크기를 맞춘다
  useEffect(() => {
    const el = areaRef.current;
    if (!el || activeTab === undefined) return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitTerminal(activeTab));
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [activeTab]);

  return (
    <main className="center">
      <div className="tabs" role="tablist">
        {tabs.map((tab) => (
          <div key={tab.id} role="tab" aria-selected={tab.id === activeTab} className={`tab ${tab.id === activeTab ? 'active' : ''} ${tab.closing ? 'closing' : ''}`}
            title={tab.title} onMouseDown={(e) => e.button === 1 && (e.preventDefault(), void closeTab(tab.id))} onClick={() => selectTab(tab.id)}>
            {tab.agent && <AgentIcon agent={tab.agent} />}
            <span className="tab-title">{tab.closing ? t('closing') : ''}{tab.title}</span>
            <button className="x" title={t('closeTab', { key: `${MOD}+Shift+W` })} onClick={(e) => { e.stopPropagation(); void closeTab(tab.id); }}><Icon name="x" /></button>
          </div>
        ))}
        <button className="addtab" title={t('newTab', { key: `${MOD}+Shift+T` })} onClick={() => void newTerminal()}><Icon name="plus" /></button>
      </div>
      <div className="term-area" ref={areaRef}>
        {tabs.map((tab) => <TerminalPane key={tab.id} tab={tab} active={tab.id === activeTab} />)}
        {!tabs.length && <StartView />}
      </div>
    </main>
  );
}
