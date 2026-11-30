import type { AccountView } from '../../shared/protocol';
import { currentLanguage, t } from './i18n';

/** 경과 시간: 방금, 5분, 3시간, 2일, 4주 */
export function age(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return t('justNow');
  if (min < 60) return t('minutes', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('hours', { n: h });
  const d = Math.floor(h / 24);
  if (d < 7) return t('days', { n: d });
  if (d < 365) return t('weeks', { n: Math.floor(d / 7) });
  return t('years', { n: Math.floor(d / 365) });
}

export const ago = (ts: number, now = Date.now()) => (now - ts < 60_000 ? t('justNow') : t('ago', { t: age(ts, now) }));

export const initials = (name: string) => (name.split('/').pop() ?? name).slice(0, 2).toUpperCase();

/** 모델명 축약: claude-opus-5-5 → opus-5-5 */
export const shortModel = (m?: string) => (m ? m.replace(/^claude-/, '') : '');

/** 토큰 수: 950, 12K, 3.4M, 1.2B */
export function fmtTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(n);
}

export function fmtMoney(v: number, currency: string): string {
  try {
    return new Intl.NumberFormat(currentLanguage(), { style: 'currency', currency }).format(v);
  } catch {
    return `${v.toFixed(2)} ${currency}`; // 모르는 통화 코드
  }
}

/** 작업 시간: 4h 49m */
export function fmtDuration(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString(currentLanguage(), { year: 'numeric', month: 'long', day: 'numeric' });

/** 앞으로 남은 시간(초기화까지) */
export const until = (ts: number, now = Date.now()) => age(now, ts);

/** 플랜 이름: claude_enterprise + enterprise_usage_based → Enterprise · 사용량 기반 */
export function planLabel(a?: AccountView): string {
  if (!a?.organizationType) return '';
  const base = a.organizationType.replace(/^claude_/, '');
  const name = base.charAt(0).toUpperCase() + base.slice(1);
  const mult = base === 'max' ? a.rateLimitTier?.match(/(\d+x)/)?.[1] : undefined;
  const parts = [mult ? `${name} ${mult}` : name];
  if (a.seatTier?.includes('usage_based')) parts.push(t('usageBased'));
  return parts.join(' · ');
}
