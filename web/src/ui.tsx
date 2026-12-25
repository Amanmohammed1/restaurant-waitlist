import { Minus, Plus, X } from 'lucide-react';
import { createContext, type ButtonHTMLAttributes, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';

type Kind = 'primary' | 'outline' | 'plain' | 'danger';
export function Button({ kind = 'outline', wide, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; wide?: boolean }) {
  return <button type="button" className={`btn btn-${kind} ${wide ? 'btn-wide' : ''} ${className}`} {...rest} />;
}

export function IconButton({ label, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} {...rest} />;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field" role="group" aria-labelledby={id}>
      <span className="field-label" id={id}>{label}</span>
      {children}
    </div>
  );
}

export function Stepper({ value, onChange, min, max, step = 1, unit = '', label }: {
  value: number; onChange: (n: number) => void; min: number; max: number; step?: number; unit?: string; label: string;
}) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => set(value - step)}><Minus size={18} /></button>
      <output>{value}{unit && <small> {unit}</small>}</output>
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => set(value + step)}><Plus size={18} /></button>
    </div>
  );
}

export function Choice<T extends string | number | null>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="choice" role="group" aria-label={label}>
      {options.map(o => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" onClick={() => onChange(!on)}><i /></button>;
}

/** One tap for 1 to 8 people, and a stepper for larger parties. */
export function SizePicker({ value, onChange, max = 40 }: { value: number; onChange: (n: number) => void; max?: number }) {
  const large = value > 8;
  const small = Math.min(8, max);
  return (
    <Group label="Number of people">
      <div className="sizes">
        {Array.from({ length: small }, (_, i) => i + 1).map(n => (
          <button key={n} type="button" aria-pressed={n === value} onClick={() => onChange(n)}>{n}</button>
        ))}
      </div>
      {max > 8 && (large
        ? <Stepper label="Number of people" value={value} min={8} max={max} onChange={onChange} />
        : <button type="button" className="link" onClick={() => onChange(9)}>More than 8 people</button>)}
    </Group>
  );
}

/** A side panel on tablets and laptops, a bottom sheet on phones. */
export function Sheet({ title, sub, onClose, children, footer }: {
  title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref} className="sheet" aria-labelledby={id}
      onCancel={e => { e.preventDefault(); onClose(); }}
      onPointerDown={e => e.target === ref.current && onClose()}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <div><h2 id={id}>{title}</h2>{sub && <p className="sub">{sub}</p>}</div>
          <IconButton label="Close" onClick={onClose}><X size={22} /></IconButton>
        </header>
        <div className="sheet-main">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}

export interface ToastAction { label: string; run: () => void }
interface Toast { text: string; bad?: boolean; actions?: ToastAction[] }
const ToastContext = createContext<(t: Toast | null) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function Toasts({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((t: Toast | null) => {
    clearTimeout(timer.current);
    setToast(t);
    if (t) timer.current = setTimeout(() => setToast(null), t.actions ? 8000 : 5000);
  }, []);
  // A popover sits above open sheets.
  useEffect(() => {
    const el = ref.current!;
    if (el.matches(':popover-open')) el.hidePopover();
    if (toast) el.showPopover();
  }, [toast]);
  return (
    <ToastContext value={show}>
      {children}
      <div ref={ref} popover="manual" className={`toast ${toast?.bad ? 'toast-bad' : ''}`} role="status">
        {toast && <><span>{toast.text}</span>{toast.actions?.map(a => <button key={a.label} type="button" onClick={() => { show(null); a.run(); }}>{a.label}</button>)}</>}
      </div>
    </ToastContext>
  );
}

export const Loading = () => <div className="loading" role="status" aria-label="Loading"><i /><i /><i /></div>;
