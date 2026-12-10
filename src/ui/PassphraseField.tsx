import { useState } from 'react';

interface Props {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  visible?: boolean;
  autoFocus?: boolean;
}

export function PassphraseField({ label, value, onChange, autoComplete, visible = false, autoFocus }: Props) {
  const [show, setShow] = useState(visible);
  return (
    <label className="field">
      <span>{label}</span>
      <span className="with-button">
        <input
          type={show ? 'text' : 'password'}
          name="password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          required
        />
        <button type="button" className="link" onClick={() => setShow(!show)}>{show ? 'Verbergen' : 'Anzeigen'}</button>
      </span>
    </label>
  );
}
