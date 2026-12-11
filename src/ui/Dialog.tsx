import { useEffect, useId, useRef, type ReactNode } from 'react';

/** Modaler Dialog des Browsers: Fokusfalle und Escape sind eingebaut. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    // Der Fokusrahmen soll die gewählte Option treffen, nicht die erste.
    if (document.activeElement?.matches('.segments button')) el.querySelector<HTMLElement>('.segments [aria-pressed="true"]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}
