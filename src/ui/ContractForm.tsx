import { useId, useRef, useState, type ReactNode } from 'react';
import { calendarState } from '../domain/calendar';
import { LAW_KINDS } from '../domain/law';
import { outlook } from '../domain/outlook';
import { emptyContract, TEMPLATES } from '../domain/templates';
import { CATEGORIES, type Contract, type Unit } from '../domain/types';
import { fromDraft, lawKindFor, toDraft, type Draft, type Errors } from './draft';
import { dayLong, euroInput, IMPORTANCE, INTERVALS, parseEuro } from './format';
import { useVault } from './vault-context';

const UNITS: Record<Unit, string> = { days: 'Tage', weeks: 'Wochen', months: 'Monate' };
const NEW_CATEGORY = '\u0000neu';

export function ContractForm({ contract }: { contract?: Contract }) {
  const { contracts, today, save } = useVault();
  const [base, setBase] = useState<Contract>(() => contract ?? emptyContract(today));
  const [d, setDraft] = useState<Draft>(() => toDraft(base));
  const [template, setTemplate] = useState<string | null>(null);
  const [customCategory, setCustomCategory] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const form = useRef<HTMLFormElement>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((old) => ({ ...old, [key]: value }));
    setErrors((old) => ({ ...old, [key]: undefined }));
  };
  const text = (key: { [K in keyof Draft]: Draft[K] extends string ? K : never }[keyof Draft]) => ({
    value: d[key] as string,
    onChange: (e: { target: { value: string } }) => set(key, e.target.value as never),
    'aria-invalid': errors[key] ? true : undefined,
  });

  const setCategory = (category: string) =>
    setDraft((old) => ({ ...old, category, lawKind: old.lawKind === lawKindFor(old.category) ? lawKindFor(category) : old.lawKind }));

  const applyTemplate = (id: string) => {
    const next = { ...emptyContract(today), id: base.id, ...TEMPLATES.find((t) => t.id === id)!.preset(today) };
    const fresh = toDraft(next);
    setTemplate(id);
    setBase(next);
    // Bereits Eingetipptes bleibt stehen, die Vorlage füllt nur Laufzeit und Einordnung.
    setDraft((old) => ({ ...fresh, name: old.name, provider: old.provider, amount: old.amount, start: old.start, payment: old.payment, notes: old.notes }));
    setErrors({});
    setCustomCategory(false);
  };

  const categories = [...new Set([...CATEGORIES, ...contracts.map((c) => c.category), d.category])].filter(Boolean);
  const { contract: preview } = fromDraft(d, base);
  const o = outlook(preview, today);

  const submit = async () => {
    const result = fromDraft(d, base);
    setErrors(result.errors);
    if (Object.keys(result.errors).length > 0) {
      setTimeout(() => {
        const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        field?.closest('details')?.setAttribute('open', '');
        field?.focus();
      });
      return;
    }
    const stale = contract && calendarState(contract, today) === 'current' && calendarState(result.contract, today) !== 'current';
    if (await save([result.contract], stale ? 'Gespeichert. Bitte auch den Kalender anpassen.' : 'Gespeichert')) location.hash = `#/vertrag/${result.contract.id}`;
  };

  return (
    <form
      ref={form}
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <header className="page-head"><h1>{contract ? `${contract.name} bearbeiten` : 'Neuer Vertrag'}</h1></header>

      {!contract && (
        <section>
          <p className="hint">Eine Vorlage füllt übliche Laufzeiten vor. Gleiche sie mit deinem Vertrag ab.</p>
          <div className="chips" role="group" aria-label="Vorlage">
            {TEMPLATES.map((t) => (
              <button key={t.id} type="button" aria-pressed={template === t.id} onClick={() => applyTemplate(t.id)}>{t.label}</button>
            ))}
          </div>
        </section>
      )}

      <fieldset>
        <legend>Das Wichtigste</legend>
        <Field label="Name" error={errors.name}><input {...text('name')} autoComplete="off" /></Field>
        <div className="fields">
          <Field label="Anbieter"><input {...text('provider')} autoComplete="off" /></Field>
          {customCategory ? (
            <Field label="Neue Kategorie"><input value={d.category} onChange={(e) => setCategory(e.target.value)} autoFocus autoComplete="off" /></Field>
          ) : (
            <Field label="Kategorie">
              <select
                value={d.category}
                onChange={(e) => {
                  if (e.target.value === NEW_CATEGORY) {
                    setCategory('');
                    setCustomCategory(true);
                  } else setCategory(e.target.value);
                }}
              >
                {categories.map((c) => <option key={c}>{c}</option>)}
                <option value={NEW_CATEGORY}>Neue Kategorie …</option>
              </select>
            </Field>
          )}
        </div>
        <div className="fields">
          <Field label="Kosten in Euro" error={errors.amount}><input {...text('amount')} inputMode="decimal" placeholder="0,00" autoComplete="off" /></Field>
          <Field label="Zahlung">
            <select {...text('interval')}>
              {Object.entries(INTERVALS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
        <Check label="Ich teile mir die Kosten" checked={d.shared} onChange={(v) => set('shared', v)} />
        {d.shared && (
          <Field label="Mein Anteil in Euro" error={errors.share}>
            <span className="with-button">
              <input {...text('share')} inputMode="decimal" autoComplete="off" />
              {[2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="link"
                  aria-label={`Durch ${n} teilen`}
                  disabled={parseEuro(d.amount) === null}
                  onClick={() => set('share', euroInput(Math.round(parseEuro(d.amount)! / n)))}
                >
                  1/{n}
                </button>
              ))}
            </span>
          </Field>
        )}
      </fieldset>

      <fieldset>
        <legend>Laufzeit und Kündigung</legend>
        <Field label="Vertragsbeginn"><input type="date" {...text('start')} /></Field>
        <div className="segments" role="group" aria-label="Art der Laufzeit">
          {([['renewing', 'Verlängert sich'], ['open', 'Unbefristet'], ['fixed', 'Endet von selbst']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={d.termKind === k} onClick={() => set('termKind', k)}>{label}</button>
          ))}
        </div>

        {d.termKind === 'fixed' && <Field label="Vertragsende" error={errors.endDate}><input type="date" {...text('endDate')} /></Field>}

        {d.termKind === 'renewing' && (
          <div className="fields">
            <Field label="Laufzeit">
              <select {...text('firstBy')}>
                <option value="months">Dauer ab Beginn</option>
                <option value="date">Endet an festem Datum</option>
              </select>
            </Field>
            {d.firstBy === 'months' ? (
              <Field label="Monate" error={errors.firstMonths}><input {...text('firstMonths')} inputMode="numeric" /></Field>
            ) : (
              <Field label="Aktuelle Laufzeit endet am" error={errors.firstEnd}><input type="date" {...text('firstEnd')} /></Field>
            )}
          </div>
        )}

        {d.termKind !== 'fixed' && (
          <div className="fields pair">
            <Field label="Kündigungsfrist" error={errors.noticeN}><input {...text('noticeN')} inputMode="numeric" /></Field>
            <Field label="Einheit"><UnitSelect value={d.noticeUnit} onChange={(v) => set('noticeUnit', v)} /></Field>
          </div>
        )}

        {d.termKind === 'open' && (
          <Field label="Kündbar zum">
            <select {...text('endsAt')}>
              <option value="any">jederzeit, nach Ablauf der Frist</option>
              <option value="month">Monatsende</option>
              <option value="quarter">Quartalsende</option>
              <option value="year">Jahresende</option>
            </select>
          </Field>
        )}

        {d.termKind === 'renewing' && (
          <>
            <Field label="Ohne Kündigung">
              <select {...text('renewalKind')}>
                <option value="open">läuft er unbefristet weiter</option>
                <option value="months">verlängert er sich um feste Monate</option>
              </select>
            </Field>
            {d.renewalKind === 'months' ? (
              <Field label="Verlängerung in Monaten" error={errors.renewalMonths}><input {...text('renewalMonths')} inputMode="numeric" /></Field>
            ) : (
              <div className="fields pair">
                <Field label="Frist danach" error={errors.laterNoticeN}><input {...text('laterNoticeN')} inputMode="numeric" /></Field>
                <Field label="Einheit danach"><UnitSelect value={d.laterNoticeUnit} onChange={(v) => set('laterNoticeUnit', v)} /></Field>
              </div>
            )}
          </>
        )}

        <p className="result" role="status">
          {o.kind === 'incomplete' && `Für Erinnerungen fehlt noch: ${o.missing.join(' und ')}.`}
          {o.kind === 'deadline' && <>Die Kündigung muss bis <strong>{dayLong(o.deadline)}</strong> eingehen, dann endet der Vertrag am {dayLong(o.end)}.</>}
          {o.kind === 'anytime' && <>Laufend kündbar, frühestens zum <strong>{dayLong(o.end)}</strong>. Die App fragt einmal im Quartal nach.</>}
          {o.kind === 'ends' && <>Der Vertrag endet am <strong>{dayLong(o.end)}</strong> von selbst.</>}
        </p>
      </fieldset>

      <fieldset>
        <legend>Erinnerung</legend>
        <Check label="Eigene Tage statt 30, 14 und 3 Tage vorher" checked={d.ownReminders} onChange={(v) => set('ownReminders', v)} />
        {d.ownReminders && <Field label="Tage vorher" error={errors.reminderDays}><input {...text('reminderDays')} inputMode="text" autoComplete="off" /></Field>}
        <Check label="Im Quartals-Check zeigen, solange laufend kündbar" checked={d.quarterlyCheck} onChange={(v) => set('quarterlyCheck', v)} />
      </fieldset>

      <details>
        <summary>Weitere Angaben</summary>
        <div className="fields">
          <Field label="Kundennummer"><input {...text('customerNo')} autoComplete="off" /></Field>
          <Field label="Vertragsnummer"><input {...text('contractNo')} autoComplete="off" /></Field>
          <Field label="Zahlungsweg"><input {...text('payment')} placeholder="Girokonto, Kreditkarte" autoComplete="off" /></Field>
          <Field label="Kündigungsweg"><input {...text('cancelVia')} placeholder="Webseite, E-Mail, Brief" autoComplete="off" /></Field>
          <Field label="E-Mail des Anbieters"><input type="email" {...text('providerEmail')} autoComplete="off" autoCapitalize="none" /></Field>
          <Field label="Wichtigkeit">
            <select {...text('importance')}>
              <option value="">Nicht eingestuft</option>
              {Object.entries(IMPORTANCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Abgeschlossen am, falls vor dem Beginn"><input type="date" {...text('signedOn')} /></Field>
        </div>
        <Field label="Vertragsart für die Klauselprüfung">
          <select {...text('lawKind')}>
            {Object.entries(LAW_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Check label="Für die Steuer relevant" checked={d.taxRelevant} onChange={(v) => set('taxRelevant', v)} />
        <Field label="Anschrift des Anbieters"><textarea rows={3} {...text('providerAddress')} placeholder={'Firma\nStraße und Hausnummer\nPLZ und Ort'} /></Field>
        <Field label="Notizen"><textarea rows={3} {...text('notes')} /></Field>
      </details>

      <div className="actions form-actions">
        <button type="submit" className="button primary">Speichern</button>
        <a className="button" href={contract ? `#/vertrag/${contract.id}` : '#/vertraege'}>Abbrechen</a>
      </div>
    </form>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {error && <small className="error-text" role="alert">{error}</small>}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="check">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

const UnitSelect = ({ value, onChange }: { value: Unit; onChange: (v: Unit) => void }) => (
  <select value={value} onChange={(e) => onChange(e.target.value as Unit)}>
    {Object.entries(UNITS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
  </select>
);
