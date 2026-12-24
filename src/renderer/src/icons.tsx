import type { AgentId, SessionRuntime } from '../../shared/protocol';
import { AGENT_NAMES } from '../../shared/protocol';
import { useT, type TKey } from './i18n';

/** 선(stroke) 아이콘 세트. 크기 14px, 두께 1.6, 둥근 끝 (design/index.html 스프라이트를 그대로 옮김) */
export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs>
        <symbol id="i-x" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></symbol>
        <symbol id="i-plus" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" /></symbol>
        <symbol id="i-chevron" viewBox="0 0 16 16"><path d="M6 3.5L10.5 8 6 12.5" /></symbol>
        <symbol id="i-more" viewBox="0 0 16 16"><g fill="currentColor" stroke="none"><circle cx="3.5" cy="8" r="1.3" /><circle cx="8" cy="8" r="1.3" /><circle cx="12.5" cy="8" r="1.3" /></g></symbol>
        <symbol id="i-refresh" viewBox="0 0 16 16"><path d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5v3h-3" /></symbol>
        <symbol id="i-branch" viewBox="0 0 16 16"><circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="6" r="1.6" /><path d="M4.5 5.1v5.8M11.5 7.6c0 2.6-7 1.4-7 3.4" /></symbol>
        <symbol id="i-terminal" viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M4.5 6l2 2-2 2M8.5 10h3" /></symbol>
        <symbol id="i-folder-plus" viewBox="0 0 16 16"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.2l1.5 1.7h6.3a1 1 0 0 1 1 1v6.3a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" /><path d="M8 7.6v3M6.5 9.1h3" /></symbol>
        <symbol id="i-warn" viewBox="0 0 16 16"><path d="M8 2.2l6 10.6H2z" /><path d="M8 6.6v3M8 11.4v.1" /></symbol>
        <symbol id="i-play" viewBox="0 0 16 16"><path d="M5 3.2l8 4.8-8 4.8z" fill="currentColor" /></symbol>
        <symbol id="i-cup" viewBox="0 0 16 16"><path d="M3 6.5h8v2.5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3zM11 7.5h1a1.5 1.5 0 0 1 0 3h-1M5.5 2.5v1.5M8 2.5v1.5" /></symbol>
        <symbol id="i-start" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /><path d="M6.7 5.7l3.6 2.3-3.6 2.3z" fill="currentColor" /></symbol>
        <symbol id="i-clock" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.3 1.4" /></symbol>
        <symbol id="i-gear" viewBox="0 0 16 16"><circle cx="8" cy="8" r="2" /><circle cx="8" cy="8" r="4.6" /><circle cx="8" cy="8" r="6.2" strokeWidth="2" strokeDasharray="2.43 2.43" /></symbol>
        <symbol id="i-min" viewBox="0 0 16 16"><path d="M3.5 8h9" /></symbol>
        <symbol id="i-max" viewBox="0 0 16 16"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" /></symbol>
        <symbol id="i-restore" viewBox="0 0 16 16"><rect x="3.5" y="5.5" width="7" height="7" rx="1.2" /><path d="M6 5.5V4.2a.7.7 0 0 1 .7-.7h5.1a.7.7 0 0 1 .7.7v5.1a.7.7 0 0 1-.7.7h-1.3" /></symbol>
        {/* 에이전트: 색뿐 아니라 모양으로도 구분 (Claude 별표, Codex 프롬프트, Gemini 별) */}
        <symbol id="i-external" viewBox="0 0 16 16"><path d="M7 3.5H3.5v9h9V9M9.5 3h3.5v3.5M12.8 3.2L7.5 8.5" /></symbol>
        <symbol id="i-claude" viewBox="75 75 1050 1050"><path fill="currentColor" stroke="none" d="M318 126L350 81L368 75L412 81L430 97L501 256L589 428L604 475L610 475L616 395L626 305L640 152L657 112L689 90L715 103L735 132L720 232L680 444L689 444L700 434L743 377L815 287L884 212L908 193L953 193L986 242L972 292L890 398L831 477L797 536L800 540L932 513L1081 488L1117 505L1121 521L1107 556L1022 578L919 598L769 634L770 638L866 646L939 646L1070 656L1104 679L1125 707L1121 728L1068 754L941 724L771 683L764 684L764 688L812 735L899 813L1009 916L1014 942L1001 961L985 959L890 887L767 783L763 784L763 790L884 973L889 1019L882 1036L855 1045L826 1040L766 955L704 860L654 776L648 779L619 1096L605 1113L573 1125L546 1105L533 1073L546 1014L577 858L590 774L597 745L591 744L528 831L432 959L357 1040L339 1047L308 1031L310 1003L328 976L429 848L495 761L536 713L535 707L255 887L206 893L185 874L188 841L198 830L279 774L488 657L491 647L487 642L330 636L123 627L98 621L75 591L77 575L98 561L367 579L475 590L491 590L493 583L483 575L380 505L267 430L178 367L162 347L155 303L184 271L222 274L233 277L356 372L462 450L480 464L486 460L486 456L420 337L330 184L320 148Z" /></symbol>
        <symbol id="i-codex" viewBox="0 0 16 16"><path d="M3 4.5L6.5 8 3 11.5M8.5 11.5H13" /></symbol>
        <symbol id="i-gemini" viewBox="0 0 16 16"><path d="M8 1.5C8.6 5.1 10.9 7.4 14.5 8 10.9 8.6 8.6 10.9 8 14.5 7.4 10.9 5.1 8.6 1.5 8 5.1 7.4 7.4 5.1 8 1.5z" fill="currentColor" /></symbol>
      </defs>
    </svg>
  );
}

export type IconName =
  | 'x' | 'external' | 'plus' | 'chevron' | 'more' | 'refresh' | 'branch' | 'terminal' | 'folder-plus' | 'warn' | 'play' | 'gear' | 'min' | 'max' | 'restore' | 'cup' | 'start' | 'clock'
  | AgentId;

export function Icon({ name }: { name: IconName }) {
  return <svg className="i"><use href={`#i-${name}`} /></svg>;
}

export function Chevron({ open }: { open: boolean }) {
  return <span className={`chev ${open ? 'open' : ''}`}><Icon name="chevron" /></span>;
}

export function AgentIcon({ agent }: { agent: AgentId }) {
  return <span className={`ag ${agent}`} title={AGENT_NAMES[agent]}><Icon name={agent} /></span>;
}

export function Logo({ size = '' }: { size?: '' | 'big' | 'huge' }) {
  return (
    <span className={`logo ${size}`}>
      <svg viewBox="0 0 24 24"><path d="M4 3l5 3.4h6L20 3v10.5a8 8 0 0 1-16 0z" /><circle cx="9" cy="12" r="1.4" /><circle cx="15" cy="12" r="1.4" /></svg>
    </span>
  );
}

/** 세션 상태는 고양이 발바닥 하나로 그린다. 부위별 애니메이션 때문에 인라인 SVG를 쓴다 */
function Paw({ outline = false }: { outline?: boolean }) {
  return (
    <svg className={`i paw ${outline ? 'out' : ''}`} viewBox="0 0 16 16">
      <g transform="rotate(-20 2.8 7.6)"><ellipse className="toe t1" cx="2.8" cy="7.6" rx="1.4" ry="1.8" /></g>
      <ellipse className="toe t2" cx="6" cy="4.2" rx="1.5" ry="1.9" />
      <ellipse className="toe t3" cx="10" cy="4.2" rx="1.5" ry="1.9" />
      <g transform="rotate(20 13.2 7.6)"><ellipse className="toe t4" cx="13.2" cy="7.6" rx="1.4" ry="1.8" /></g>
      <path className="pad" d="M8 8.4c-2.4 0-4.4 2.1-4.4 4 0 1.3 1 2 2.1 2 .8 0 1.4-.5 2.3-.5s1.5.5 2.3.5c1.1 0 2.1-.7 2.1-2 0-1.9-2-4-4.4-4z" />
    </svg>
  );
}

const RUNTIME_LABEL: Record<SessionRuntime, TKey> = {
  working: 'stWorking',
  idle: 'stIdle',
  waiting: 'stWaiting',
  stopped: 'stStopped',
  unknown: 'stUnknown',
};

export function StatusIcon({ runtime }: { runtime: SessionRuntime }) {
  const t = useT();
  return (
    <span className={`st-${runtime}`} title={t(RUNTIME_LABEL[runtime])}>
      <Paw outline={runtime === 'unknown'} />
    </span>
  );
}
