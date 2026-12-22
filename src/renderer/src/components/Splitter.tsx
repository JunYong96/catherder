import { useRef } from 'react';
import { updateSettings } from '../actions';
import { useT } from '../i18n';
import { getState } from '../store';

/** 패널 폭 범위(시안 기준). 중앙은 최소 320px을 보장한다 */
const PANEL = {
  left: { v: '--lw', other: '--rw', min: 200, max: 480 },
  right: { v: '--rw', other: '--lw', min: 260, max: 560 },
} as const;
const CENTER_MIN = 320;
/** 터미널을 좌우로 나눴을 때: 영역 최소 폭(240) 두 개와 분할선 */
const CENTER_MIN_SPLIT = 485;

/** 좌/우 경계선 드래그로 패널 폭을 조절한다. 더블클릭하면 기본 폭으로 돌아간다 */
export function Splitter({ side, otherHidden }: { side: 'left' | 'right'; otherHidden: boolean }) {
  const t = useT();
  const st = useRef<{ x: number; w: number } | null>(null);
  const cfg = PANEL[side];
  const app = () => document.getElementById('app')!;
  const px = (name: string) => parseFloat(getComputedStyle(app()).getPropertyValue(name));

  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      title={t('splitterTip')}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        st.current = { x: e.clientX, w: px(cfg.v) };
        e.currentTarget.classList.add('drag');
        document.body.classList.add('resizing');
      }}
      onPointerMove={(e) => {
        if (!st.current) return;
        const gap = px('--gap');
        const otherUsed = otherHidden ? 0 : px(cfg.other) + gap;
        const centerMin = getState().split === 'row' ? CENTER_MIN_SPLIT : CENTER_MIN;
        const room = app().clientWidth - 3 * gap - otherUsed - centerMin;
        const delta = (e.clientX - st.current.x) * (side === 'left' ? 1 : -1);
        const w = Math.max(cfg.min, Math.min(cfg.max, room, st.current.w + delta));
        app().style.setProperty(cfg.v, `${w}px`);
      }}
      onPointerUp={(e) => end(e.currentTarget)}
      onPointerCancel={(e) => end(e.currentTarget)}
      onDoubleClick={() => {
        app().style.removeProperty(cfg.v);
        saveWidth(0);
      }}
    />
  );

  /** 조절한 폭은 다음 실행에도 유지한다(0이면 기본 폭) */
  function saveWidth(w: number) {
    void updateSettings({ layout: side === 'left' ? { leftWidth: w } : { rightWidth: w } });
  }

  function end(el: HTMLElement) {
    if (st.current) saveWidth(Math.round(px(cfg.v)));
    st.current = null;
    el.classList.remove('drag');
    document.body.classList.remove('resizing');
  }
}
