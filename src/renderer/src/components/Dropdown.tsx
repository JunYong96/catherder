import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../icons';

export interface Option {
  value: string;
  label: string;
}

/** 브라우저 기본 선택 상자 대신 앱 디자인(점 메뉴와 같은 모양)으로 그린 선택 상자 */
export function Dropdown({ value, options, onChange }: { value: string; options: Option[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation();
      setOpen(false);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    setOpen(true);
    const items = [...(wrap.current?.querySelectorAll<HTMLButtonElement>('.dd-opt') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const down = e.key === 'ArrowDown';
    items[i < 0 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : -1) + items.length) % items.length]?.focus();
  };

  return (
    <div className={`dd ${open ? 'open' : ''}`} ref={wrap} onKeyDown={onKey}>
      <button type="button" className="dd-btn" onClick={() => setOpen(!open)}>
        <span>{current?.label}</span>
        <Icon name="chevron" />
      </button>
      <div className="dd-list" role="listbox">
        {options.map((o) => (
          <button key={o.value} type="button" role="option" aria-selected={o.value === value}
            className={`dd-opt ${o.value === value ? 'on' : ''}`} onClick={() => pick(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}
