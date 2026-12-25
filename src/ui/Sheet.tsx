import type { ReactNode } from 'react';

export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="backdrop" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="close" aria-label="Close" onClick={onClose}>✕</button></header>
        <div className="sheet-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </section>
    </div>
  );
}

export function Stepper({ label, value, min = 0, max = 999, onChange }: { label: string; value: number; min?: number; max?: number; onChange: (n: number) => void }) {
  return (
    <div className="stepper">
      <span>{label}</span>
      <button aria-label={`${label}: less`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output>{value}</output>
      <button aria-label={`${label}: more`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

export const Toggle = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <button className={`toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)}><span>{label}</span><i /></button>
);
