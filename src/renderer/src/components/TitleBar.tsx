import { useEffect, useState } from 'react';
import { openSettings, requestQuit, setPanelHidden } from '../actions';
import { useT } from '../i18n';
import { AgentIcon, Icon, Logo } from '../icons';
import { useStore } from '../store';

const isMac = window.catherder.platform === 'darwin';

/** 선택된 터미널 탭의 컨텍스트: 세션 탭은 패키지·브랜치·에이전트, 일반 셸 탭은 탭 이름, 탭이 없으면 앱 이름 (F4-3) */
function Context() {
  const tab = useStore((s) => s.tabs.find((t) => t.id === s.activeTab));
  const session = useStore((s) => (tab?.sessionId ? s.all.sessions.find((x) => x.id === tab.sessionId) : undefined));
  const pkg = useStore((s) => (session ? s.packages.find((p) => p.id === session.packageId) : undefined));
  if (!tab) return <span className="ctx">CatHerder</span>;
  if (!session || !pkg) return <span className="ctx">{tab.title}</span>;
  return (
    <span className="ctx" title={pkg.path}>
      <span className="ctx-pkg">{pkg.displayName}</span>
      {session.branch && <span className="ctx-branch"><Icon name="branch" />{session.branch}</span>}
      <span className="ctx-agent"><AgentIcon agent={session.agent} />{session.model ?? ''}</span>
    </span>
  );
}

function PanelToggle({ side }: { side: 'left' | 'right' }) {
  const t = useT();
  const hidden = useStore((s) => (side === 'left' ? s.leftHidden : s.rightHidden));
  const x = side === 'left' ? 2 : 10.5;
  return (
    <button
      className={`tb-btn ${hidden ? '' : 'on'}`}
      title={t(side === 'left' ? 'toggleLeft' : 'toggleRight')}
      onClick={() => setPanelHidden(side, !hidden)}
    >
      <svg viewBox="0 0 16 16">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d={side === 'left' ? 'M6 2.5v11' : 'M10 2.5v11'} />
        <rect className="fill" x={x} y="3" width="3.5" height="10" />
      </svg>
    </button>
  );
}

function WindowControls() {
  const t = useT();
  const [max, setMax] = useState(false);
  useEffect(() => {
    void window.catherder.isMaximized().then(setMax);
    return window.catherder.onMaximized(setMax);
  }, []);
  return (
    <div className="win-ctl">
      <button title={t('minimize')} onClick={() => window.catherder.minimize()}><Icon name="min" /></button>
      <button title={t(max ? 'restore' : 'maximize')} onClick={() => window.catherder.toggleMaximize()}><Icon name={max ? 'restore' : 'max'} /></button>
      <button className="close" title={t('close')} onClick={() => void requestQuit()}><Icon name="x" /></button>
    </div>
  );
}

export function TitleBar() {
  const t = useT();
  return (
    // 빈 영역은 창 드래그 영역(-webkit-app-region: drag)이며, 더블클릭 최대화는 OS가 처리한다
    <header className={`titlebar ${isMac ? 'mac' : ''}`}>
      <div className="brand"><Logo /><Context /></div>
      <PanelToggle side="left" />
      <div className="spacer" />
      <PanelToggle side="right" />
      <button className="tb-btn" title={t('settingsTip', { key: isMac ? '⌘,' : 'Ctrl+,' })} onClick={() => openSettings()}>
        <svg className="i"><use href="#i-gear" /></svg>
      </button>
      {/* macOS는 OS의 신호등 버튼을 쓴다(좌측). Windows는 직접 그린다 */}
      {!isMac && <WindowControls />}
    </header>
  );
}
