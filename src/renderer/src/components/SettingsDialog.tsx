import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ZOOM_MAX, ZOOM_MIN, type AgentId, type Language, type ProviderTokens, type TokenTotals } from '../../../shared/protocol';
import { checkUpdate, closeSettings, downloadUpdate, loadStats, requestQuit, scanTokens, sendTestNotification, updateSettings } from '../actions';
import { ago, fmtDate, fmtDuration, fmtTokens, planLabel, shortModel } from '../format';
import { LANGUAGE_NAMES, useT, type TKey } from '../i18n';
import { AgentIcon, Icon } from '../icons';
import { useStore } from '../store';
import { Dropdown } from './Dropdown';

function Switch({ checked, disabled, title, onChange }: { checked: boolean; disabled?: boolean; title?: string; onChange: (v: boolean) => void }) {
  return (
    <label className={`switch ${disabled ? 'disabled' : ''}`} title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

/** 로그인 계정(읽기 전용, F5-1 결정). 계정 전환은 추후 지원 */
function AccountPanel({ agent }: { agent: AgentId }) {
  const t = useT();
  const a = useStore((s) => s.accounts.find((x) => x.agent === agent));
  if (!a) return null;
  const rows: [TKey, string | undefined][] = [
    ['accountEmail', a.email],
    ['accountName', a.name],
    ['accountOrg', a.organization],
    ['accountPlan', planLabel(a)],
    ['accountDir', a.configDir],
  ];
  return (
    <div className="account" data-account={agent}>
      {!a.email && <div className="empty-note"><Icon name="warn" /><span>{t('accountNone')}</span></div>}
      <dl>{rows.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>
      <p className="desc small">{t('accountLater')}</p>
    </div>
  );
}

function AgentsSection() {
  const t = useT();
  const agents = useStore((s) => s.agents);
  const visible = useStore((s) => s.settings?.agentVisible);
  const accounts = useStore((s) => s.accounts);
  const [openAccount, setOpenAccount] = useState<AgentId>();
  const installed = agents.filter((a) => a.installed); // 로컬에 설치된 에이전트만 보인다 (F5-1-1)
  return (
    <>
      <h3>{t('secAgents')}</h3>
      <p className="desc">{t('agentsDesc')}</p>
      {installed.map((a) => (
        <div key={a.id}>
          <div className="row">
            <div className="l with-icon">
              <AgentIcon agent={a.id} />
              <div><div className="t">{a.name}</div><div className="s">{t('installedAt', { path: a.cliPath ?? '' })}</div></div>
            </div>
            <div className="r">
              {accounts.some((x) => x.agent === a.id) && (
                <button className={`btn ${openAccount === a.id ? 'on' : ''}`} data-account-btn={a.id} aria-expanded={openAccount === a.id}
                  onClick={() => setOpenAccount(openAccount === a.id ? undefined : a.id)}>{t('account')}</button>
              )}
              <Switch title={t('showSessions')} checked={visible?.[a.id] ?? true} onChange={(v) => void updateSettings({ agentVisible: { [a.id]: v } })} />
            </div>
          </div>
          {openAccount === a.id && <AccountPanel agent={a.id} />}
        </div>
      ))}
      {!installed.length && (
        <div className="empty-note">
          <Icon name="warn" />
          <span>{t('noAgents')}</span>
        </div>
      )}
      <p className="desc small">{t('laterAgents')}</p>
    </>
  );
}

function TerminalSection() {
  const t = useT();
  const shells = useStore((s) => s.shells);
  const term = useStore((s) => s.settings?.terminal);
  const [path, setPath] = useState(term?.customPath ?? '');
  useEffect(() => setPath(term?.customPath ?? ''), [term?.customPath]);
  if (!term) return null;
  const options = [
    { value: 'default', label: t('terminalDefault', { name: shells[0]?.name ?? '-' }) },
    ...shells.map((s) => ({ value: s.id, label: s.name })),
    { value: 'custom', label: t('terminalCustom') },
  ];
  const savePath = (p: string) => void updateSettings({ terminal: { customPath: p.trim() } });
  return (
    <>
      <h3>{t('secTerminal')}</h3>
      <p className="desc">{t('terminalDesc')}</p>
      <div className="row">
        <div className="l"><div className="t">{t('terminalUse')}</div><div className="s">{t('terminalUseDesc')}</div></div>
        <div className="r"><Dropdown value={term.shellId} options={options} onChange={(v) => void updateSettings({ terminal: { shellId: v } })} /></div>
      </div>
      {term.shellId === 'custom' && (
        <div className="row">
          <div className="l"><div className="t">{t('terminalPath')}</div><div className="s">{t('terminalPathDesc')}</div></div>
          <div className="r">
            <input className="field" value={path} placeholder={t('terminalPathPlaceholder')} onChange={(e) => setPath(e.target.value)}
              onBlur={() => savePath(path)} onKeyDown={(e) => e.key === 'Enter' && savePath(path)} />
            <button className="btn" onClick={async () => {
              const p = await window.catherder.pickFile();
              if (p) savePath(p);
            }}>{t('browse')}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** 워크스페이스: 우측 목록의 기준 경로 */
function WorkspaceSection() {
  const t = useT();
  const saved = useStore((s) => s.settings?.workspacePath);
  const [path, setPath] = useState(saved ?? '');
  useEffect(() => setPath(saved ?? ''), [saved]);
  if (saved === undefined) return null;
  const save = (p: string) => void updateSettings({ workspacePath: p.trim() });
  return (
    <>
      <h3>{t('secWorkspace')}</h3>
      <p className="desc">{t('wsDesc')}</p>
      <div className="row">
        <div className="l"><div className="t">{t('wsPath')}</div><div className="s">{t('wsPathDesc')}</div></div>
        <div className="r">
          <input className="field" data-ws-path value={path} onChange={(e) => setPath(e.target.value)}
            onBlur={() => save(path)} onKeyDown={(e) => e.key === 'Enter' && save(path)} />
          <button className="btn" onClick={async () => {
            const p = await window.catherder.pickFolder();
            if (p) save(p);
          }}>{t('browse')}</button>
        </div>
      </div>
    </>
  );
}

/** 알림 (F5-3): 앱 탭에서 실행 중인 에이전트만 대상으로 한다(사용자 결정) */
function NotificationSection() {
  const t = useT();
  const n = useStore((s) => s.settings?.notifications);
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    void window.catherder.notifySupported().then(setSupported);
  }, []);
  if (!n) return null;
  const rows: { key: 'done' | 'input'; title: TKey; desc: TKey }[] = [
    { key: 'done', title: 'notiDone', desc: 'notiDoneDesc' },
    { key: 'input', title: 'notiInput', desc: 'notiInputDesc' },
  ];
  return (
    <>
      <h3>{t('secNoti')}</h3>
      <p className="desc">{t('notiDesc')}</p>
      {!supported && (
        <div className="empty-note">
          <Icon name="warn" />
          <span>{t('notiUnsupported')}</span>
        </div>
      )}
      <div className="row">
        <div className="l"><div className="t">{t('notiOn')}</div></div>
        <div className="r"><Switch checked={n.enabled} onChange={(v) => void updateSettings({ notifications: { enabled: v } })} /></div>
      </div>
      {rows.map((r) => (
        <div className="row" key={r.key}>
          <div className="l"><div className="t">{t(r.title)}</div><div className="s">{t(r.desc)}</div></div>
          <div className="r"><Switch checked={n[r.key]} disabled={!n.enabled} onChange={(v) => void updateSettings({ notifications: { [r.key]: v } })} /></div>
        </div>
      ))}
      <div className="row">
        <div className="l"><div className="t">{t('notiSound')}</div></div>
        <div className="r">
          <div className="seg">
            {(['mute', 'system'] as const).map((v) => (
              <button key={v} className={n.sound === v ? 'on' : ''} onClick={() => void updateSettings({ notifications: { sound: v } })}>
                {t(v === 'mute' ? 'soundMute' : 'soundSystem')}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="row">
        <div className="l"><div className="t">{t('notiTest')}</div><div className="s">{t('notiTestDesc')}</div></div>
        <div className="r"><button className="btn" disabled={!supported} onClick={sendTestNotification}>{t('notiTestBtn')}</button></div>
      </div>
      {window.catherder.platform === 'win32' && <p className="desc small">{t('notiOsHint')}</p>}
    </>
  );
}

const totalOf = (x: TokenTotals) => x.input + x.output + x.cacheWrite + x.cacheRead;
const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** 공급자 카드: 토큰은 하위 에이전트를 포함한 합계, 막대와 아래 줄에 하위 에이전트 몫을 따로 보여준다(사용자 결정) */
function ProviderCard({ agent, name, on, data, grand }: { agent: AgentId; name: string; on: boolean; data?: ProviderTokens; grand: number }) {
  const t = useT();
  const total = data ? totalOf(data.tokens) : 0;
  const sub = data ? totalOf(data.subagent) : 0;
  const share = pctOf(total, grand);
  return (
    <div className="pcard" data-provider={agent}>
      <div className="top">
        <span className="title">{name}<span className={`pill ${on ? 'on' : ''}`}>{t(on ? 'tokOn' : 'tokOff')}</span></span>
        <button className="btn" onClick={() => void updateSettings({ tokenTracking: { [agent]: !on } })}>{t(on ? 'tokDeactivate' : 'tokActivate')}</button>
      </div>
      <div className="models">{on && data?.models.length ? data.models.map(shortModel).join(', ') : t('tokNoModel')}</div>
      <div className="nums">
        <span>{t('tokTokens', { n: fmtTokens(total) })}</span>
        <span>{t('tokSessTurns', { s: data?.sessions ?? 0, t: data?.turns ?? 0 })}</span>
        <span>{on && data ? `${share}%` : 'n/a'}</span>
      </div>
      <div className="pbar">
        <i style={{ width: `${pctOf(total - sub, grand)}%`, background: `var(--${agent})` }} />
        <i className="sub" style={{ width: `${pctOf(sub, grand)}%`, background: `var(--${agent})` }} />
      </div>
      {on && data && total > 0 && (
        <>
          <div className="psub">{t('tokSplit', { main: 100 - pctOf(sub, total), sub: pctOf(sub, total), runs: data.subagentRuns })}</div>
          <div className="psub">{t('tokBreakdown', { i: fmtTokens(data.tokens.input), o: fmtTokens(data.tokens.output), w: fmtTokens(data.tokens.cacheWrite), r: fmtTokens(data.tokens.cacheRead) })}</div>
        </>
      )}
    </div>
  );
}

/** 통계 및 사용량 (F5-5). 생성된 PR 카드는 빼기로 했다(사용자 결정) */
function StatsSection() {
  const t = useT();
  const stats = useStore((s) => s.stats);
  const agents = useStore((s) => s.agents).filter((a) => a.installed);
  const tracking = useStore((s) => s.settings?.tokenTracking);
  const serverQuery = useStore((s) => s.settings?.usage.serverQuery ?? true);
  if (!stats || !tracking) return null;
  const { app, tokens } = stats;
  const on = agents.filter((a) => tracking[a.id]);
  const byAgent = new Map(tokens.providers.map((p) => [p.agent, p]));
  const grand = tokens.providers.reduce((n, p) => n + totalOf(p.tokens), 0);
  const sessions = tokens.providers.reduce((n, p) => n + p.sessions, 0);
  const scanText = tokens.scanning ? t('tokScanning') : tokens.scannedAt ? t('tokScanned', { t: ago(tokens.scannedAt) }) : t('tokNotScanned');
  return (
    <>
      <h3>{t('secStats')}</h3>
      <p className="desc">{t('statsDesc')}</p>
      <div className="stat-cards">
        <div className="stat"><span className="ic"><Icon name="start" /></span><div><div className="v" data-stat="started">{app.agentsStarted}</div><div className="k">{t('statStarted')}</div></div></div>
        <div className="stat"><span className="ic"><Icon name="clock" /></span><div><div className="v" data-stat="work">{fmtDuration(app.workMs)}</div><div className="k">{t('statWork')}</div></div></div>
      </div>
      <div className="since">{t('statSince', { date: fmtDate(app.since) })}</div>

      <div className="box">
        <div className="box-head">
          <div><div className="title">{t('tokOverview')}</div><div className="sub" data-scan-state>{scanText}</div></div>
          <button className={`icon-btn ${tokens.scanning ? 'spin' : ''}`} title={t('tokRescan')} disabled={!on.length || tokens.scanning} onClick={() => void scanTokens()}><Icon name="refresh" /></button>
        </div>
        {on.length ? (
          <>
            <div className="sum">
              <div><b data-sum="tokens">{fmtTokens(grand)}</b><span>{t('tokTotal')}</span></div>
              <div><b>{sessions}</b><span>{t('tokSessions')}</span></div>
              <div><b>{on.length}</b><span>{t('tokProviders')}</span></div>
            </div>
            <p className="desc small">{t('tokScope')}</p>
          </>
        ) : (
          <div className="dashed">
            <div className="title">{t('tokStartTitle')}</div>
            <div className="sub">{t('tokStartDesc')}</div>
            <div className="btns">
              {agents.map((a, i) => (
                <button key={a.id} className={`btn ${i ? '' : 'accent'}`} data-track={a.id} onClick={() => void updateSettings({ tokenTracking: { [a.id]: true } })}>
                  {t('tokActivateAgent', { agent: a.name })}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="box-head">
        <div><div className="title">{t('tokProvTitle')}</div><div className="sub">{t('tokProvSub', { on: on.length, data: tokens.providers.filter((p) => totalOf(p.tokens) > 0).length })}</div></div>
        <span className="pill">{t('tokSessionsPill', { n: sessions })}</span>
      </div>
      <div className="pgrid">
        {agents.map((a) => <ProviderCard key={a.id} agent={a.id} name={a.name} on={!!tracking[a.id]} data={byAgent.get(a.id)} grand={grand} />)}
      </div>

      <h4>{t('usageSubTitle')}</h4>
      <div className="row">
        <div className="l"><div className="t">{t('usageServerQuery')}</div><div className="s">{t('usageServerQueryDesc')}</div></div>
        <div className="r"><Switch checked={serverQuery} onChange={(v) => void updateSettings({ usage: { serverQuery: v } })} /></div>
      </div>
    </>
  );
}

function DesignSection() {
  const t = useT();
  const theme = useStore((s) => s.settings?.theme ?? 'dark');
  const language = useStore((s) => s.settings?.language ?? 'ko');
  const savedZoom = useStore((s) => s.settings?.zoom ?? 100);
  // 끄는 동안에는 숫자만 바꾸고, 놓았을 때 적용한다(끌 때마다 화면 크기가 바뀌면 손잡이가 마우스에서 벗어난다)
  const [zoom, setZoom] = useState(savedZoom);
  useEffect(() => setZoom(savedZoom), [savedZoom]);
  const commitZoom = () => zoom !== savedZoom && void updateSettings({ zoom });
  return (
    <>
      <h3>{t('secDesign')}</h3>
      <div className="row">
        <div className="l"><div className="t">{t('theme')}</div></div>
        <div className="r">
          <div className="seg">
            {(['dark', 'light'] as const).map((v) => (
              <button key={v} className={theme === v ? 'on' : ''} onClick={() => void updateSettings({ theme: v })}>{t(v)}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="row">
        <div className="l"><div className="t">{t('language')}</div></div>
        <div className="r">
          <Dropdown value={language} options={(Object.keys(LANGUAGE_NAMES) as Language[]).map((v) => ({ value: v, label: LANGUAGE_NAMES[v] }))}
            onChange={(v) => void updateSettings({ language: v as Language })} />
        </div>
      </div>
      <div className="row">
        <div className="l"><div className="t">{t('zoom')}</div></div>
        <div className="r">
          <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={10} value={zoom} aria-label={t('zoom')}
            style={{ '--r': (zoom - ZOOM_MIN) / (ZOOM_MAX - ZOOM_MIN) } as React.CSSProperties}
            onChange={(e) => setZoom(Number(e.target.value))} onPointerUp={commitZoom} onKeyUp={commitZoom} onBlur={commitZoom} />
          <span className="zoom-val">{zoom}%</span>
        </div>
      </div>
    </>
  );
}

/** 앱 업데이트 (planning/08-auto-update.md). 업데이트 기능이 꺼진 빌드(개발 실행 등)에서는 자동 확인 스위치만 보인다 */
function UpdateSection() {
  const t = useT();
  const check = useStore((s) => s.settings?.update.check ?? true);
  const u = useStore((s) => s.update);
  const ver = u?.version ?? '';
  const status =
    !u?.enabled ? ''
    : u.phase === 'checking' ? t('updateChecking')
    : u.phase === 'available' ? t('updateAvailable', { v: ver })
    : u.phase === 'downloading' ? t('updateDownloading', { p: u.percent ?? 0 })
    : u.phase === 'ready' ? t('updateReady', { v: ver })
    : u.phase === 'error' && u.problem ? t(`updateProb_${u.problem}` as TKey)
    : u.upToDate ? t('updateUpToDate')
    : '';
  return (
    <>
      <h3>{t('secUpdate')}</h3>
      <p className="desc">{t('updateDesc')}</p>
      <div className="row">
        <div className="l"><div className="t">{t('updateAutoCheck')}</div><div className="s">{t('updateAutoCheckDesc')}</div></div>
        <div className="r"><Switch checked={check} onChange={(v) => void updateSettings({ update: { check: v } })} /></div>
      </div>
      <div className="row">
        <div className="l">
          <div className="t">{t('updateCurrent')}: {__APP_VERSION__}</div>
          <div className="s" data-update-status>{status}</div>
        </div>
        <div className="r">
          {u?.enabled && u.phase === 'available' && <button className="btn accent" data-update-action="download" onClick={() => void downloadUpdate()}>{t('updateDownload')}</button>}
          {u?.enabled && u.phase === 'ready' && <button className="btn accent" data-update-action="install" onClick={() => { closeSettings(); void requestQuit({ update: true }); }}>{t('updateInstall')}</button>}
          {u?.enabled && u.phase !== 'available' && u.phase !== 'ready' && (
            <button className="btn" data-update-action="check" disabled={u.phase === 'checking' || u.phase === 'downloading'} onClick={() => void checkUpdate()}>{t('updateCheckNow')}</button>
          )}
        </div>
      </div>
    </>
  );
}

/** 설정 분류: 항목을 추가하려면 이 배열에 { id, label, render } 하나를 더한다 (F5) */
const SECTIONS: { id: string; label: TKey; render: () => ReactNode }[] = [
  { id: 'agents', label: 'secAgents', render: () => <AgentsSection /> },
  { id: 'workspace', label: 'secWorkspace', render: () => <WorkspaceSection /> },
  { id: 'terminal', label: 'secTerminal', render: () => <TerminalSection /> },
  { id: 'noti', label: 'secNoti', render: () => <NotificationSection /> },
  { id: 'stats', label: 'secStats', render: () => <StatsSection /> },
  { id: 'design', label: 'secDesign', render: () => <DesignSection /> },
  // macOS는 앱 안 업데이트가 없어 분류를 숨긴다
  ...(window.catherder.platform === 'darwin' ? [] : [{ id: 'update', label: 'secUpdate' as const, render: () => <UpdateSection /> }]),
];

export function SettingsDialog() {
  const t = useT();
  const open = useStore((s) => s.settingsOpen);
  const section = useStore((s) => s.settingsSection);
  const [sec, setSec] = useState(SECTIONS[0].id);
  const box = useRef<HTMLDivElement>(null);
  // 열리면 요청한 분류를 보여주고 포커스를 창 안으로 옮긴다. 터미널에 포커스가 남아 있으면 입력이 셸로 들어간다.
  // 계정 정보는 열 때마다 다시 읽는다(터미널에서 로그인했을 수 있다)
  useEffect(() => {
    if (!open) return;
    setSec(SECTIONS.some((s) => s.id === section) ? section : SECTIONS[0].id);
    box.current?.focus();
    void loadStats();
  }, [open, section]);
  if (!open) return null;
  const close = closeSettings;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" role="dialog" aria-label={t('settings')} tabIndex={-1} ref={box}>
        <div className="dlg-head"><span>{t('settings')}</span><button className="icon-btn" title={t('close')} onClick={close}><Icon name="x" /></button></div>
        <div className="dlg-body">
          <nav className="dlg-nav">
            {SECTIONS.map((s) => <button key={s.id} data-sec={s.id} className={s.id === sec ? 'active' : ''} onClick={() => setSec(s.id)}>{t(s.label)}</button>)}
            <div className="app-ver" data-app-version>CatHerder {__APP_VERSION__}</div>
          </nav>
          <div className="dlg-content">{SECTIONS.find((s) => s.id === sec)?.render()}</div>
        </div>
      </div>
    </div>
  );
}
