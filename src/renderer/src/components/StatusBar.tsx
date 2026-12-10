import { useEffect, useRef, useState } from 'react';
import { AGENT_NAMES, type AgentUsage, type SleepMode } from '../../../shared/protocol';
import { downloadUpdate, keepAwakeActive, openSettings, refreshUsage, requestQuit, updateSettings } from '../actions';
import { ago, fmtMoney, planLabel, until } from '../format';
import { useT, type TKey } from '../i18n';
import { AgentIcon, Icon } from '../icons';
import { useStore } from '../store';

const SLEEP: Record<SleepMode, [TKey, TKey]> = {
  on: ['sleepOn', 'sleepOnDesc'],
  agent: ['sleepAgent', 'sleepAgentDesc'],
  off: ['sleepOff', 'sleepOffDesc'],
};

/** 팝업 밖을 누르거나 Esc를 누르면 닫는다 */
function useDismiss(open: boolean, wrap: React.RefObject<HTMLDivElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const onEvent = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e instanceof MouseEvent && wrap.current?.contains(e.target as Node)) return;
      close();
    };
    document.addEventListener('mousedown', onEvent);
    document.addEventListener('keydown', onEvent);
    return () => {
      document.removeEventListener('mousedown', onEvent);
      document.removeEventListener('keydown', onEvent);
    };
  }, [open, wrap, close]);
}

/** 사용량 막대: 80% 이상 주황, 95% 이상 빨강 (F6-1) */
function UBar({ pct, wide }: { pct?: number; wide?: boolean }) {
  const p = pct ?? 0;
  return <span className={`ubar ${wide ? 'wide' : ''} ${p >= 95 ? 'crit' : p >= 80 ? 'warn' : ''}`}><i style={{ width: `${p}%` }} /></span>;
}

const pctText = (u?: AgentUsage) => (u?.percent === undefined ? '–' : `${Math.round(u.percent)}%`);

/** 대표 사용률이 어느 기준인지: 가장 높은 한도 창, 없으면 월간 */
function primaryLabel(u: AgentUsage, t: ReturnType<typeof useT>): string {
  if (!u.windows.length) return t('usageMonthly');
  const top = u.windows.reduce((a, b) => (b.percent > a.percent ? b : a));
  return t(`win_${top.kind}` as TKey);
}

/** 사용량 팝업 옆에 열리는 세부 패널 */
function UsageDetail({ u }: { u: AgentUsage }) {
  const t = useT();
  const account = useStore((s) => s.accounts.find((a) => a.agent === u.agent));
  const plan = planLabel(account);
  return (
    <div className="popup detail" data-usage-detail={u.agent}>
      <div className="pop-head">
        <span className="with-icon"><AgentIcon agent={u.agent} />{AGENT_NAMES[u.agent]}</span>
        <span className="sub">{u.checking ? t('usageChecking') : u.fetchedAt ? t('usageUpdated', { t: ago(u.fetchedAt) }) : ''}</span>
      </div>
      {(u.problem || u.source === 'cache') && (
        <div className="unote">
          {u.problem && <div className="p"><Icon name="warn" /><span>{t(`usageProb_${u.problem}` as TKey)}</span></div>}
          {u.source === 'cache' && <div className="s">{t('usageFromCache')}</div>}
        </div>
      )}
      {u.fetchedAt === undefined ? (
        <div className="empty">{t('usageNoData')}</div>
      ) : (
        <div className="ucard">
          {plan && <div className="line"><span>{t('accountPlan')}</span><span className="muted">{plan}</span></div>}
          {u.windows.map((w) => (
            <div key={w.kind}>
              <div className="line"><span>{t(`win_${w.kind}` as TKey)}</span><span>{Math.round(w.percent)}%</span></div>
              <UBar pct={w.percent} wide />
              {w.resetsAt !== undefined && <div className="meta"><span>{t('usageResetsIn', { t: until(w.resetsAt) })}</span></div>}
            </div>
          ))}
          {u.credit && (
            <div>
              <div className="line"><span>{t('usageCredit')} <span className="muted">· {t('usageMonthly')}</span></span><span>{Math.round(u.credit.percent)}%</span></div>
              <UBar pct={u.credit.percent} wide />
              <div className="meta">
                <span>{fmtMoney(u.credit.used, u.credit.currency)} / {fmtMoney(u.credit.limit, u.credit.currency)}</span>
                <span>{t('usageResetsIn', { t: until(u.credit.resetsAt) })}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 좌측: 에이전트별 구독 사용량 (F6-1). 세션 노출을 끈 에이전트는 표시하지 않는다.
 * 시안의 정렬 기준·상세/간략 전환은 사용량을 주는 에이전트가 Claude 하나뿐이라 넣지 않았다(에이전트가 늘면 추가).
 */
function UsageArea() {
  const t = useT();
  const visible = useStore((s) => s.settings?.agentVisible);
  const all = useStore((s) => s.usage);
  const accounts = useStore((s) => s.accounts);
  const usage = all.filter((u) => visible?.[u.agent] ?? true);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string>();
  const [, tick] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, wrap, close);
  useEffect(() => {
    if (!open) return;
    void refreshUsage(); // 직전 조회 후 1분 안이면 Core가 조회하지 않는다
    const id = window.setInterval(() => tick((n) => n + 1), 30_000); // 'n분 전' 갱신
    return () => window.clearInterval(id);
  }, [open]);
  if (!usage.length) return <div />;
  const selected = usage.find((u) => u.agent === sel);
  const checking = usage.some((u) => u.checking);
  const toggleSel = (agent: string) => setSel(sel === agent ? undefined : agent);
  const goSettings = (section: string) => {
    setOpen(false);
    openSettings(section);
  };
  return (
    <div className="sb-wrap" ref={wrap}>
      <button className={`sb-btn ${open ? 'open' : ''}`} title={t('usageTitle')} aria-haspopup="menu" data-usage-btn onClick={() => setOpen(!open)}>
        <span>{t('usageLabel')}</span>
        {usage.map((u) => (
          <span key={u.agent} className={`uitem ${u.problem && u.problem !== 'off' ? 'stale' : ''}`}>
            <AgentIcon agent={u.agent} /><UBar pct={u.percent} /><span>{pctText(u)}</span>
          </span>
        ))}
      </button>
      {open && (
        <>
          <div className="popup" role="menu">
            <div className="pop-head">
              <span>{t('usageTitle')} <span className="sub">· {t('usageAll')}</span></span>
              <button className={`icon-btn ${checking ? 'spin' : ''}`} title={t('usageRefresh')} disabled={checking} onClick={() => void refreshUsage()}><Icon name="refresh" /></button>
            </div>
            {usage.map((u) => {
              const plan = planLabel(accounts.find((a) => a.agent === u.agent));
              return (
                <div key={u.agent} className={`pop-row ${sel === u.agent ? 'sel' : ''}`} role="menuitem" tabIndex={0} data-usage-row={u.agent}
                  onClick={() => toggleSel(u.agent)} onKeyDown={(e) => e.key === 'Enter' && toggleSel(u.agent)}>
                  <AgentIcon agent={u.agent} />
                  <div className="grow">
                    <div className="t">{AGENT_NAMES[u.agent]}{plan && <span className="muted"> · {plan}</span>}</div>
                    <div className="s">{u.fetchedAt === undefined ? t('usageNoData') : <>{primaryLabel(u, t)} <UBar pct={u.percent} /> {pctText(u)}</>}</div>
                  </div>
                  <span className="muted"><Icon name="chevron" /></span>
                </div>
              );
            })}
            <hr />
            <div className="pop-row" role="menuitem" tabIndex={0} data-go="stats" onClick={() => goSettings('stats')} onKeyDown={(e) => e.key === 'Enter' && goSettings('stats')}>
              <span className="grow t">{t('usageDetails')}</span><span className="muted"><Icon name="chevron" /></span>
            </div>
            <div className="pop-row" role="menuitem" tabIndex={0} data-go="agents" onClick={() => goSettings('agents')} onKeyDown={(e) => e.key === 'Enter' && goSettings('agents')}>
              <span className="grow t">{t('usageAccounts')}</span><span className="muted"><Icon name="chevron" /></span>
            </div>
          </div>
          {selected && <UsageDetail u={selected} />}
        </>
      )}
    </div>
  );
}

/**
 * 새 버전이 있거나 받는 중이거나 설치 준비가 끝났을 때만 보이는 버튼.
 * 새 버전 표시를 누르면 바로 받지 않고, 위쪽에 다운로드 버튼이 든 팝업을 연다
 */
function UpdateButton() {
  const t = useT();
  const u = useStore((s) => s.update);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, wrap, close);
  if (!u?.enabled || !u.version) return null;
  const download = () => {
    setOpen(false);
    void downloadUpdate();
  };
  if (u.phase === 'available') {
    return (
      <div className="sb-wrap update-wrap" ref={wrap}>
        <button className={`sb-btn update ${open ? 'open' : ''}`} data-update-btn="available" aria-haspopup="menu" onClick={() => setOpen(!open)}>
          <span className="dot on" /><span>{t('updateBarAvailable', { v: u.version })}</span>
        </button>
        {open && (
          <div className="popup right update" role="menu">
            <div className="pop-head"><span>{t('updateAvailable', { v: u.version })}</span></div>
            <div className="pop-act">
              <button className="btn accent" data-update-action="download" onClick={download}>{t('updateDownload')}</button>
            </div>
          </div>
        )}
      </div>
    );
  }
  if (u.phase === 'downloading') {
    return <div className="sb-wrap update-wrap"><span className="sb-btn update" data-update-btn="downloading"><span className="dot on" /><span>{t('updateBarDownloading', { p: u.percent ?? 0 })}</span></span></div>;
  }
  if (u.phase === 'ready') {
    return <div className="sb-wrap update-wrap"><button className="sb-btn update" data-update-btn="ready" title={t('updateInstall')} onClick={() => void requestQuit({ update: true })}><span className="dot on" /><span>{t('updateInstall')}</span></button></div>;
  }
  return null;
}

/** 하단 상태바: 좌측 사용량(F6-1), 우측 업데이트 알림과 절전 방지(F6-2) */
export function StatusBar() {
  const t = useT();
  const mode = useStore((s) => s.settings?.sleep ?? 'agent');
  const active = useStore((s) => keepAwakeActive(s));
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = useRef(() => setOpen(false)).current;
  useDismiss(open, wrap, close);

  const name = t(SLEEP[mode][0]);
  return (
    <footer className="statusbar">
      <UsageArea />
      <UpdateButton />
      <div className="sb-wrap" ref={wrap}>
        <button className={`sb-btn ${open ? 'open' : ''}`} title={t('sleepTitle')} aria-haspopup="menu" onClick={() => setOpen(!open)}>
          <Icon name="cup" />
          <span className="sleep-label">{name}</span>
          <span className={`dot ${active ? 'on' : ''}`} />
        </button>
        {open && (
          <div className="popup right" role="menu">
            <div className="pop-head">
              <span>{t('sleepTitle')}</span>
              <span className="sub">{mode === 'off' ? name : `${name} · ${t(active ? 'sleepActive' : 'sleepIdle')}`}</span>
            </div>
            {(Object.keys(SLEEP) as SleepMode[]).map((k) => (
              <div key={k} className="pop-row opt" role="menuitemradio" aria-checked={k === mode} tabIndex={0} data-sleep={k}
                onClick={() => void updateSettings({ sleep: k })} onKeyDown={(e) => e.key === 'Enter' && void updateSettings({ sleep: k })}>
                <span className={`radio ${k === mode ? 'sel' : ''}`} />
                <div className="grow"><div className="t">{t(SLEEP[k][0])}</div><div className="s">{t(SLEEP[k][1])}</div></div>
              </div>
            ))}
          </div>
        )}
      </div>
    </footer>
  );
}
