import { memo, useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import type { PackageInfo, SessionSummary } from '../../../shared/protocol';
import { activateSession, addPackageFlow, removePackage, startSessionFlow } from '../actions';
import { activeFoldKeys, activeSessions, branchKey, clearOverrides, isOpen, packageKey } from '../fold';
import { age, initials } from '../format';
import { useT } from '../i18n';
import { AgentIcon, Chevron, Icon, Logo, StatusIcon } from '../icons';
import { sameFields, setState, useStore } from '../store';
import { Skeleton } from './Skeleton';

/** 접기 헤더: 클릭과 Enter/Space로 접고 편다 */
export const foldProps = (onToggle: () => void) => ({
  role: 'button',
  tabIndex: 0,
  onClick: onToggle,
  onKeyDown: (e: KeyboardEvent) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onToggle();
    }
  },
});

/**
 * 목록이 갱신돼도 내용이 같은 행은 다시 그리지 않는다. 경과 시간 표시가 바뀐 경우는 다시 그린다
 * (부모가 다시 그려질 때 경과 시간이 갱신되던 기존 동작 유지)
 */
const SessionRow = memo(SessionRowView, (a, b) => a.indent === b.indent && sameFields(a.s, b.s) && age(a.s.lastActivityAt) === age(b.s.lastActivityAt));

function SessionRowView({ s, indent }: { s: SessionSummary; indent: 1 | 2 }) {
  const t = useT();
  return (
    <div className={`sess ${indent === 1 ? 'nobranch' : ''}`} role="button" tabIndex={0} title={s.model ? `${s.title} · ${s.model}` : s.title}
      onClick={() => void activateSession(s.id)} onKeyDown={(e) => e.key === 'Enter' && void activateSession(s.id)}>
      <StatusIcon runtime={s.runtime} />
      <AgentIcon agent={s.agent} />
      <span className="stitle">{s.title}</span>
      {s.external && <span className="ext-ic" title={t('externalTip')} aria-label={t('external')}><Icon name="external" /></span>}
      <span className="time">{age(s.lastActivityAt)}</span>
    </div>
  );
}

/** 패키지 위의 "사용 중인 세션". 5줄까지만 보이고 그보다 많으면 목록 안에서 스크롤한다 */
function ActiveSessions({ sessions, packages, loading }: { sessions: SessionSummary[]; packages: PackageInfo[]; loading: boolean }) {
  const t = useT();
  const names = useMemo(() => new Map(packages.map((p) => [p.id, p.displayName])), [packages]);
  const list = useMemo(() => activeSessions(sessions).filter((s) => names.has(s.packageId)), [sessions, names]);
  return (
    <div className="act-box" data-active-sessions>
      <div className="act-title"><span>{t('activeSessions')}</span>{!loading && <span className="badge">{list.length}</span>}</div>
      <div className="act-list">
        {loading ? <Skeleton rows={2} />
          : list.length ? list.map((s) => {
            const pkg = names.get(s.packageId) ?? '';
            return (
              <div key={s.id} className="sess act-row" role="button" tabIndex={0} title={s.branch ? `${pkg} · ${s.branch}` : pkg}
                onClick={() => void activateSession(s.id)} onKeyDown={(e) => e.key === 'Enter' && void activateSession(s.id)}>
                <StatusIcon runtime={s.runtime} />
                <AgentIcon agent={s.agent} />
                <span className="stitle">{s.title}</span>
                <span className="apkg">{pkg}</span>
              </div>
            );
          })
          : <div className="act-empty">{t('noActiveSessions')}</div>}
      </div>
    </div>
  );
}

/** 사용자가 직접 접거나 편 상태를 기록한다. 이후에는 활성 세션 유무보다 이 값이 우선한다 */
const setOpen = (key: string, open: boolean) => setState((s) => ({ openL: new Map(s.openL).set(key, open) }));

/** 펼쳐진 패키지의 본문. 접힌 패키지는 마운트하지 않으므로 그룹핑·정렬도 하지 않는다 */
function PackageBody({ p, sessions, active, openL }: { p: PackageInfo; sessions: SessionSummary[]; active: ReadonlySet<string>; openL: ReadonlyMap<string, boolean> }) {
  const t = useT();
  // 브랜치별로 묶고 최근 활동순으로 정렬한다. 브랜치 기록이 없는 세션은 패키지 바로 아래에 둔다 (F2-3)
  const { branches, loose } = useMemo(() => {
    const map = new Map<string, SessionSummary[]>();
    const loose: SessionSummary[] = [];
    for (const s of sessions) {
      if (!s.branch) loose.push(s);
      else {
        const list = map.get(s.branch);
        if (list) list.push(s);
        else map.set(s.branch, [s]);
      }
    }
    return { branches: [...map].sort((a, b) => b[1][0].lastActivityAt - a[1][0].lastActivityAt), loose };
  }, [sessions]);

  return (
    <>
      {branches.map(([b, list]) => {
        const bk = branchKey(p.id, b);
        const bOpen = isOpen(openL.get(bk), active.has(bk));
        return (
          <div key={b}>
            <div className="branch fold" {...foldProps(() => setOpen(bk, !bOpen))}>
              <Chevron open={bOpen} />
              <Icon name="branch" />
              <span className="bname" title={b}>{b}</span>
              {bOpen ? <span className="time">{age(list[0].lastActivityAt)}</span> : <span className="badge">{list.length}</span>}
            </div>
            {bOpen && list.map((s) => <SessionRow key={s.id} s={s} indent={2} />)}
          </div>
        );
      })}
      {loose.map((s) => <SessionRow key={s.id} s={s} indent={1} />)}
      {!sessions.length && <div className="branch time">{t('noSessionsShort')}</div>}
    </>
  );
}

function PackageGroup({ p, sessions, active }: { p: PackageInfo; sessions: SessionSummary[]; active: ReadonlySet<string> }) {
  const t = useT();
  const openL = useStore((s) => s.openL);
  const pk = packageKey(p.id);
  const pOpen = isOpen(openL.get(pk), active.has(pk));

  return (
    <div className={`pkg ${p.missing ? 'missing' : ''}`}>
      <div className="pkg-head fold" {...foldProps(() => setOpen(pk, !pOpen))}>
        <Chevron open={pOpen} />
        <span className="avatar">{initials(p.displayName)}</span>
        <span className="name" title={p.path}>{p.displayName}</span>
        {p.missing && <span className="pkg-warn" title={t('pkgMissing', { path: p.path })}><Icon name="warn" /></span>}
        {!pOpen && <span className="badge">{sessions.length}</span>}
        <button className="icon-btn add" title={t('pkgNewSession')} data-new-session={p.id}
          onClick={(e) => { e.stopPropagation(); void startSessionFlow(p); }}><Icon name="plus" /></button>
        <button className="icon-btn del" title={t('pkgRemove')}
          onClick={(e) => { e.stopPropagation(); void removePackage(p.id); }}><Icon name="x" /></button>
      </div>
      {pOpen && <PackageBody p={p} sessions={sessions} active={active} openL={openL} />}
    </div>
  );
}

export function PackagePanel() {
  const t = useT();
  const packages = useStore((s) => s.packages);
  const all = useStore((s) => s.all);
  const ready = useStore((s) => s.ready);
  const byPkg = useMemo(() => {
    const m = new Map<string, SessionSummary[]>();
    for (const s of all.sessions) {
      const list = m.get(s.packageId);
      if (list) list.push(s);
      else m.set(s.packageId, [s]);
    }
    return m;
  }, [all]);
  const active = useMemo(() => activeFoldKeys(all.sessions), [all]);

  // 새로 활성이 된 패키지·브랜치는 사용자가 닫아 두었더라도 다시 펼친다
  const prevActive = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const fresh = [...active].filter((k) => !prevActive.current.has(k));
    prevActive.current = active;
    if (!fresh.length) return;
    setState((s) => {
      const openL = clearOverrides(s.openL, fresh);
      return openL === s.openL ? {} : { openL };
    });
  }, [active]);

  let body;
  if (!ready) body = <Skeleton rows={6} />;
  else if (!packages.length) {
    body = (
      <div className="empty-state">
        <Logo size="big" />
        <div className="t">{t('pkgEmptyTitle')}</div>
        <div className="s">{t('pkgEmptyDesc')}</div>
        <button className="primary" onClick={() => void addPackageFlow()}><Icon name="plus" /> {t('addPackage')}</button>
      </div>
    );
  } else if (all.scanning && !all.sessions.length) body = <Skeleton rows={6} />;
  else body = packages.map((p) => <PackageGroup key={p.id} p={p} sessions={byPkg.get(p.id) ?? []} active={active} />);

  return (
    <aside className="panel left">
      <ActiveSessions sessions={all.sessions} packages={packages} loading={!ready || (all.scanning && !all.sessions.length)} />
      <div className="head">
        <span>{t('packages')} <span className="sub">{packages.length || ''}</span></span>
        <button className="primary" title={t('addPackage')} aria-label={t('addPackage')} onClick={() => void addPackageFlow()}><Icon name="plus" /></button>
      </div>
      <div className="scroll">{body}</div>
    </aside>
  );
}
