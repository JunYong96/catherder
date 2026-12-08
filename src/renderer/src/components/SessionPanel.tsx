import { memo, useEffect, useMemo, useState } from 'react';
import { AGENT_NAMES, type SessionView } from '../../../shared/protocol';
import { activateSession, copyText, deleteSession, openSessionDir, openSettings, refreshSessions, setQuery } from '../actions';
import { ago } from '../format';
import { useT } from '../i18n';
import { AgentIcon, Chevron, Icon } from '../icons';
import { sameFields, setState, toggleIn, useStore } from '../store';
import { foldProps } from './PackagePanel';
import { Skeleton } from './Skeleton';

function SessionMenu({ s, onClose }: { s: SessionView; onClose: () => void }) {
  const t = useT();
  useEffect(() => {
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && (e.target as Element).closest('.menu-wrap')) return;
      onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [onClose]);
  const running = s.runtime === 'working' || s.runtime === 'idle' || s.runtime === 'waiting' || s.terminalId !== undefined;
  const run = (fn: () => void) => () => {
    fn();
    onClose();
  };
  return (
    <div className="menu" role="menu">
      <button role="menuitem" onClick={run(() => void copyText(s.id, t('idCopied')))}>{t('copyId')}</button>
      <button role="menuitem" onClick={run(() => void copyText(s.startCwd, t('pathCopied')))}>{t('copyPath')}</button>
      <button role="menuitem" onClick={run(() => void openSessionDir(s.id))}>{t('openDir')}</button>
      <hr />
      {/* 실행 중인 세션은 삭제하지 않는다(미결 19 결정). Core도 한 번 더 확인한다 */}
      <button role="menuitem" className="danger" disabled={running} title={running ? t('deleteRunningTip') : undefined}
        onClick={run(() => void deleteSession(s.id, s.title))}>{t('deleteSession')}</button>
    </div>
  );
}

/** 내용이 같은 카드는 다시 그리지 않는다. 경과 시간 표시가 바뀐 경우는 다시 그린다 */
const SessionCard = memo(SessionCardView, (a, b) =>
  a.missing === b.missing && a.menuOpen === b.menuOpen && a.setMenu === b.setMenu
  && sameFields(a.s, b.s) && ago(a.s.lastActivityAt) === ago(b.s.lastActivityAt));

function SessionCardView({ s, missing, menuOpen, setMenu }: { s: SessionView; missing: boolean; menuOpen: boolean; setMenu: (id: string | null) => void }) {
  const t = useT();
  return (
    <div className="card">
      <div className="top">
        <div className="title">{s.title}</div>
        <div className="menu-wrap">
          <button className="icon-btn" title={t('more')} aria-haspopup="menu" onClick={() => setMenu(menuOpen ? null : s.id)}><Icon name="more" /></button>
          {menuOpen && <SessionMenu s={s} onClose={() => setMenu(null)} />}
        </div>
      </div>
      {s.firstPrompt && <div className="preview"><b>{t('prompt')}</b> {s.firstPrompt}</div>}
      <div className="foot">
        <AgentIcon agent={s.agent} />
        <span>{AGENT_NAMES[s.agent]}</span>
        {s.runtime === 'working' && <span className="tag run">{t('tagWorking')}</span>}
        {s.runtime === 'waiting' && <span className="tag wait">{t('tagWaiting')}</span>}
        {s.external && <span className="tag ext">{t('tagExternal')}</span>}
        {missing && <span className="tag warn">{t('tagPathMissing')}</span>}
        <span title={t('turnsTip')}>{t('turns', { n: s.turnCount, ago: ago(s.lastActivityAt) })}</span>
        <span className="model">{s.model ?? ''}</span>
      </div>
      <div className="actions">
        {/* 이미 탭에 열린 세션은 채운 버튼·터미널 아이콘으로 새로 여는 버튼과 구별한다 */}
        <button className={`activate ${s.terminalId !== undefined ? 'goto' : ''}`} onClick={() => void activateSession(s.id)}>
          <Icon name={s.terminalId !== undefined ? 'terminal' : 'play'} /> {t(s.terminalId !== undefined ? 'goToTab' : 'activate')}
        </button>
      </div>
    </div>
  );
}

export function SessionPanel() {
  const t = useT();
  const ws = useStore((s) => s.ws);
  const query = useStore((s) => s.query);
  const foldedR = useStore((s) => s.foldedR);
  const scan = useStore((s) => s.scan);
  const noticeDismissed = useStore((s) => s.noticeDismissed);
  const ready = useStore((s) => s.ready);
  const [menu, setMenu] = useState<string | null>(null);

  const total = useMemo(() => ws.groups.reduce((n, g) => n + g.sessions.length, 0), [ws]);
  const searching = !!query.trim();
  const failed = scan.failedCount;

  let body;
  if (!ready) body = <Skeleton rows={5} />;
  else if (!ws.path) {
    body = (
      <div className="empty">
        <p>{t('wsNotSet')}</p>
        <button className="btn" data-ws-set onClick={() => openSettings('workspace')}>{t('wsSetPath')}</button>
      </div>
    );
  } else if (ws.missing && !total) body = <div className="empty">{t('wsMissing')}</div>;
  else if (scan.scanning && !total) body = <Skeleton rows={5} />;
  else if (!total) body = <div className="empty">{t(searching ? 'noResults' : 'noSessions')}</div>;
  else {
    body = ws.groups.map((g) => {
      // 검색 중에는 접힌 그룹의 결과도 보이도록 모두 펼친다
      const key = `w:${g.path}`;
      const open = searching || !foldedR.has(key);
      return (
        <div key={g.path} data-ws-group={g.folder}>
          <div className="grp-head fold" title={g.path} {...foldProps(() => setState((s) => ({ foldedR: toggleIn(s.foldedR, key) })))}>
            <span><Chevron open={open} />{g.folder}</span>
            <span className="badge">{g.sessions.length}</span>
          </div>
          {open && g.sessions.map((s) => <SessionCard key={s.id} s={s} missing={g.missing} menuOpen={menu === s.id} setMenu={setMenu} />)}
        </div>
      );
    });
  }

  return (
    <aside className="panel right">
      <div className="head">
        <span title={ws.path}>{t('workspaceSessions')} <span className="sub">{total || ''}</span></span>
        <button className={`icon-btn ${scan.scanning ? 'spinning' : ''}`} title={t('refreshSessions')} onClick={() => void refreshSessions()}>
          <Icon name="refresh" />
        </button>
      </div>
      <div className="search">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('searchPlaceholder')} />
      </div>
      {failed > 0 && failed !== noticeDismissed && !scan.scanning && (
        <div className="notice">
          <Icon name="warn" />
          <span>{t('failedFiles', { n: failed })}</span>
          <button className="icon-btn" title={t('close')} onClick={() => setState({ noticeDismissed: failed })}><Icon name="x" /></button>
        </div>
      )}
      <div className="scroll">{body}</div>
    </aside>
  );
}
