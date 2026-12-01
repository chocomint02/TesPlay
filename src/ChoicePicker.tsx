import { useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { Modal } from './components';
import './choice-picker.css';

export type Choice = { id: string; label: string; description?: string };

/** A touch-friendly replacement for a dropdown: a large row that opens a sheet of choice cards. */
export default function ChoicePicker({ label, title, icon, choices, value, disabled, fallback = 'Not set', onChange, className = '' }: {
  label: string; title?: string; icon?: ReactNode; choices: Choice[]; value: string; disabled?: boolean; fallback?: string;
  onChange: (value: string) => void; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = choices.find(choice => choice.id === value);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true })); };
  return <>
    <button ref={trigger} type="button" className={`choice-trigger ${className}`} disabled={disabled} aria-haspopup="dialog"
      aria-label={`${label}: ${selected?.label || fallback}. Change`} onClick={() => setOpen(true)}>
      {icon && <span className="choice-trigger-icon" aria-hidden="true">{icon}</span>}
      {title && <span className="choice-trigger-title">{title}</span>}
      <strong>{selected?.label || fallback}</strong>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
    {open && <Modal title={label} className="choice-sheet" onClose={close}>
      <div className="choice-cards" role="radiogroup" aria-label={label}>
        {choices.map(choice => <button type="button" role="radio" key={choice.id} aria-checked={choice.id === value}
          onClick={() => { if (choice.id !== value) onChange(choice.id); close(); }}>
          <span className="choice-card-text"><strong>{choice.label}</strong>{choice.description && <small>{choice.description}</small>}</span>
          <span className="choice-card-mark" aria-hidden="true">{choice.id === value && <Check size={18} strokeWidth={3} />}</span>
        </button>)}
      </div>
    </Modal>}
  </>;
}
