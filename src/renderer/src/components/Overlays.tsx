import { useEffect, useRef } from 'react';
import { closeDialog } from '../actions';
import { setState, useStore } from '../store';

/** 확인·안내 창. 설정 창 위에도 뜬다 */
export function DialogHost() {
  const d = useStore((s) => s.dialog);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 마지막 버튼(주 동작)이 아니라 첫 버튼(취소/확인)에 포커스해 실수로 위험한 동작을 고르지 않게 한다
    box.current?.querySelector<HTMLButtonElement>('.m-actions button')?.focus();
  }, [d]);
  if (!d) return null;
  return (
    <div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && closeDialog(null)}>
      <div className="modal" role="dialog" aria-modal="true" ref={box}>
        <div className="m-title">{d.title}</div>
        <div className="m-body">{d.body}</div>
        <div className="m-actions">
          {d.actions.map((a) => (
            <button key={a.value} className={`btn ${a.kind ?? ''}`} onClick={() => closeDialog(a.value === 'cancel' ? null : a.value)}>{a.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const t = useStore((s) => s.toast);
  useEffect(() => {
    if (!t) return;
    const timer = setTimeout(() => setState({ toast: undefined }), 2500);
    return () => clearTimeout(timer);
  }, [t]);
  return t ? <div className="toast" role="status">{t.text}</div> : null;
}
