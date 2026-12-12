import { useState, type ReactNode } from 'react';
import { calendarState, wantedCopy } from '../domain/calendar';
import { awaitsConfirmation, confirmationDates } from '../domain/cancellation';
import { yearlyCents } from '../domain/costs';
import { addDays, workdayOnOrBefore } from '../domain/dates';
import { openIncrease, priceAt, priceChanges, priceList, removePrice } from '../domain/price';
import { checkClauses, claudePrompt } from '../domain/law';
import { keyDate, outlook, reminders, status } from '../domain/outlook';
import type { Contract } from '../domain/types';
import { CalendarDialog } from './CalendarDialog';
import { CancelDialog } from './CancelDialog';
import { ConfirmedDialog, FollowUpDialog } from './ConfirmationDialogs';
import { Dialog } from './Dialog';
import { day, dayLong, euro, IMPORTANCE, inDays, INTERVALS, noticeText, percent, priceText, termText, VIA } from './format';
import { Icon } from './Icon';
import { DocumentSection } from './Documents';
import { IncreaseNotice } from './IncreaseNotice';
import { PriceDialog } from './PriceDialog';
import { useVault } from './vault-context';

export function ContractDetail({ contract: c }: { contract: Contract }) {
  const { today, save, remove, notify, documents } = useVault();
  const [dialog, setDialog] = useState<'cancel' | 'confirmed' | 'followUp' | 'calendar' | 'price' | 'delete' | null>(null);
  const state = status(c, today);
  const o = outlook(c, today);
  const key = keyDate(c, today);
  const kept = key !== null && c.keptDeadline === key.date;
  const upcoming = reminders(c, today);
  const findings = checkClauses(c);
  const calendar = calendarState(c, today);
  const unconfirmed = awaitsConfirmation(c, today);
  const nextAsk = confirmationDates(c).find((d) => d > today);
  const docCount = documents.filter((d) => d.contractId === c.id).length;
  const increase = openIncrease(c, today);
  const prices = priceList(c);
  const currentPrice = priceAt(prices, today);
  const changes = priceChanges(c);
  const close = () => setDialog(null);

  return (
    <>
      <a className="back" href="#/vertraege"><Icon name="back" />Verträge</a>
      <header className="page-head">
        <div>
          <h1>{c.name}</h1>
          <p className="hint">{[c.provider, c.category].filter(Boolean).join(', ')}</p>
        </div>
        <a className="button" href={`#/bearbeiten/${c.id}`}>Bearbeiten</a>
      </header>

      {['changed', 'next', 'remove'].includes(calendar) && (
        <div className="notice soon" role="status">
          <p>
            <strong>Kalender anpassen.</strong>{' '}
            {calendar === 'changed' && `Im Kalender steht noch „${c.calendar!.name}“ am ${day(c.calendar!.date)}. Das stimmt nicht mehr mit diesem Vertrag überein.`}
            {calendar === 'next' && 'Die neue Frist steht noch nicht im Kalender.'}
            {calendar === 'remove' && `Der Eintrag am ${day(c.calendar!.date)} ist überflüssig geworden.`}
          </p>
          <button type="button" className="button" onClick={() => setDialog('calendar')}>Kalender anpassen</button>
        </div>
      )}

      <section className="summary">
        {state === 'cancelled' && <p className="lead">Gekündigt. Der Vertrag endet am <strong>{dayLong(c.cancellation!.endsOn)}</strong>.</p>}
        {unconfirmed && (
          <p>
            <strong>Der Anbieter hat noch nicht bestätigt.</strong>{' '}
            {c.cancellation!.askedOn && `Nachgehakt am ${day(c.cancellation!.askedOn)}. `}
            {nextAsk && `Nächste Erinnerung am ${day(nextAsk)}.`}
          </p>
        )}
        {state === 'cancelled' && c.cancellation!.confirmedOn && <p className="hint">Bestätigung eingetragen am {day(c.cancellation!.confirmedOn)}</p>}
        {state === 'ended' && <p className="lead">Beendet und im Archiv.</p>}
        {state === 'active' && o.kind === 'incomplete' && (
          <p className="lead">Keine Erinnerung möglich: {o.missing.join(' und ')} {o.missing.length > 1 ? 'fehlen' : 'fehlt'}.</p>
        )}
        {state === 'active' && o.kind === 'ends' && <p className="lead">Endet am <strong>{dayLong(o.end)}</strong> von selbst, {inDays(today, o.end)}.</p>}
        {state === 'active' && o.kind === 'anytime' && (
          <p className="lead">Laufend kündbar. Geht die Kündigung heute ein, endet der Vertrag voraussichtlich am <strong>{dayLong(o.end)}</strong>.</p>
        )}
        {state === 'active' && o.kind === 'deadline' && o.trial && (
          <>
            <p className="lead">Kostenlose Probezeit. Kündige bis <strong>{dayLong(o.deadline)}</strong>, {inDays(today, o.deadline)}.</p>
            <p>
              Sonst wird es ab {day(addDays(o.end, 1))} kostenpflichtig{priceText(c) && ` mit ${priceText(c)}`}{o.renewsUntil && ` und läuft mindestens bis ${day(o.renewsUntil)}`}.
            </p>
          </>
        )}
        {state === 'active' && o.kind === 'deadline' && !o.trial && (
          <>
            <p className="lead">
              Kündigung muss bis <strong>{dayLong(o.deadline)}</strong> eingehen, {inDays(today, o.deadline)}.
            </p>
            <p>
              Der Vertrag endet dann am {day(o.end)}. Sonst {o.renewsUntil ? `läuft er bis ${day(o.renewsUntil)}` : 'läuft er unbefristet weiter und ist laufend kündbar'}.
              {workdayOnOrBefore(o.deadline) !== o.deadline && ` Der letzte Tag ist kein Werktag, plane den Eingang bis ${day(workdayOnOrBefore(o.deadline))} ein.`}
            </p>
          </>
        )}
        {state === 'active' && (
          <p className="hint">
            {kept
              ? 'Du behältst den Vertrag. Für diese Frist kommt keine Warnung mehr.'
              : upcoming.length > 0
                ? `Erinnerung am ${upcoming.map((r) => day(r.date)).join(', ')}${o.kind === 'anytime' ? ' im Quartals-Check' : ''}`
                : o.kind === 'incomplete' ? '' : 'Keine weitere Erinnerung geplant.'}
          </p>
        )}
        <div className="actions">
          {state === 'active' && <button type="button" className="button primary" onClick={() => setDialog('cancel')}>Kündigen</button>}
          {state === 'active' && key && key.kind !== 'ends' && !kept && (
            <button type="button" className="button" onClick={() => save([{ ...c, keptDeadline: key.date }], 'Wird behalten, nächste Warnung zur folgenden Frist')}>Behalten</button>
          )}
          {kept && <button type="button" className="button" onClick={() => save([{ ...c, keptDeadline: null }], 'Warnungen sind wieder an')}>Doch wieder warnen</button>}
          {unconfirmed && <button type="button" className="button primary" onClick={() => setDialog('confirmed')}>Bestätigung eintragen</button>}
          {unconfirmed && <button type="button" className="button" onClick={() => setDialog('followUp')}>Nachhaken</button>}
          {c.cancellation && state === 'cancelled' && <button type="button" className="button" onClick={() => setDialog('cancel')}>Kündigung ändern</button>}
          {c.cancellation && <button type="button" className="button" onClick={() => save([{ ...c, cancellation: null }], 'Vertrag läuft wieder')}>Kündigung zurücknehmen</button>}
          {calendar === 'none' && wantedCopy(c, today) && <button type="button" className="button" onClick={() => setDialog('calendar')}>In den Kalender</button>}
        </div>
      </section>

      {increase && <IncreaseNotice contract={c} increase={increase} heading={false} onCancel={() => setDialog('cancel')} />}

      <section className="block">
        <h2>Kosten</h2>
        <Facts
          rows={[
            ['Betrag', c.amountCents === null ? 'Noch nicht eingetragen' : `${euro(c.amountCents)} ${INTERVALS[c.interval]}`],
            ['Dein Anteil', c.ownShareCents !== null && `${euro(c.ownShareCents)} ${INTERVALS[c.interval]}`],
            ['Im Jahr', c.interval !== 'once' && c.amountCents !== null && euro(yearlyCents(c))],
            ['Zahlungsweg', c.payment],
            ['Steuer', c.taxRelevant && 'Als relevant markiert'],
            ['Wichtigkeit', c.importance && IMPORTANCE[c.importance]],
          ]}
        />
        {changes.length > 0 && (
          <>
            <h3>Preisverlauf{c.ownShareCents !== null && ', dein Anteil'}</h3>
            <ul className="rows">
              {changes.toReversed().map(({ price, before, yearly }) => (
                <li key={price.from} className="check-row">
                  <div>
                    <span><strong>{priceText(price)}</strong> {percent(yearly, before)}</span>
                    <span className="hint">
                      {price.from > today ? 'Angekündigt ab' : 'Ab'} {day(price.from)}{price === currentPrice && ', gilt heute'}{price.byProvider && ', vom Anbieter erhöht'}
                    </span>
                  </div>
                  <button type="button" className="link" aria-label={`Preis ab ${day(price.from)} entfernen`} onClick={() => save([removePrice(c, price.from, today)], 'Preis entfernt')}>Entfernen</button>
                </li>
              ))}
              <li className="check-row">
                <div>
                  <span><strong>{priceText(prices[0])}</strong></span>
                  <span className="hint">Seit Beginn{prices[0] === currentPrice && ', gilt heute'}</span>
                </div>
              </li>
            </ul>
          </>
        )}
        {state !== 'ended' && c.amountCents !== null && <button type="button" className="button" onClick={() => setDialog('price')}>Neuer Preis</button>}
      </section>

      <section className="block">
        <h2>Vertrag</h2>
        <Facts
          rows={[
            ['Beginn', c.start && day(c.start)],
            ['Probezeit', c.trial && `Kostenlos bis ${day(c.trial.end)}, kündbar bis ${day(addDays(c.trial.end, -c.trial.noticeDays))}`],
            ['Abgeschlossen', c.signedOn && day(c.signedOn)],
            ['Laufzeit', termText(c)],
            ['Kündigungsfrist', c.term.kind !== 'fixed' && c.term.notice && noticeText(c.term.notice)],
            ['Kündigungsweg', c.cancelVia],
            ['Kundennummer', c.customerNo],
            ['Vertragsnummer', c.contractNo],
            ['Gekündigt am', c.cancellation?.sentOn && `${day(c.cancellation.sentOn)}${c.cancellation.via ? ` ${VIA[c.cancellation.via].by}` : ''}`],
            ['Anbieter', [c.providerAddress, c.providerEmail].filter(Boolean).join('\n')],
            ['Notizen', c.notes],
          ]}
        />
      </section>

      {c.lawKind !== 'none' && (
        <section className="block">
          <h2>Klauselprüfung</h2>
          <ul className="findings">
            {findings.map((f) => (
              <li key={f.title} className={f.level}>
                <Icon name={f.level === 'problem' ? 'alert' : f.level === 'ok' ? 'check' : 'info'} />
                <div>
                  <strong>{f.level === 'problem' ? `Vermutlich unwirksam: ${f.title}` : f.title}</strong>
                  <p>{f.text}</p>
                  {f.url && <a href={f.url} target="_blank" rel="noopener noreferrer">{f.norm}</a>}
                </div>
              </li>
            ))}
          </ul>
          {findings.some((f) => f.level === 'problem') && (
            <p>Ist eine Klausel unwirksam, kommst du oft früher aus dem Vertrag. Lass dir das bestätigen, bevor du dich darauf verlässt.</p>
          )}
          <p className="hint">
            Geprüft werden nur Laufzeit, Verlängerung und Frist nach festen Regeln für Verbraucherverträge mit vorformulierten Bedingungen. Rechtsprechung und der Wortlaut deiner Klausel fließen
            nicht ein. Die berechnete Frist oben folgt immer deinem Vertrag.
          </p>
          <button
            type="button"
            className="button"
            onClick={() =>
              navigator.clipboard.writeText(claudePrompt(c)).then(
                () => notify('Prüftext kopiert, ohne Namen und Nummern'),
                () => notify('Kopieren hat der Browser nicht erlaubt'),
              )
            }
          >
            Prüftext für Claude kopieren
          </button>
        </section>
      )}

      <DocumentSection contract={c} />

      <button type="button" className="link danger" onClick={() => setDialog('delete')}>Vertrag endgültig löschen</button>

      {dialog === 'cancel' && <CancelDialog contract={c} onClose={close} />}
      {dialog === 'confirmed' && <ConfirmedDialog contract={c} onClose={close} />}
      {dialog === 'followUp' && <FollowUpDialog contract={c} onClose={close} />}
      {dialog === 'price' && <PriceDialog contract={c} onClose={close} />}
      {dialog === 'calendar' && <CalendarDialog contracts={[c]} onClose={close} />}
      {dialog === 'delete' && (
        <Dialog title={`${c.name} löschen?`} onClose={close}>
          <p>Der Vertrag verschwindet unwiderruflich, auch aus dem Archiv{docCount > 0 && `, samt ${docCount === 1 ? 'einem Dokument' : `${docCount} Dokumenten`}`}. Läuft er nur aus, halte stattdessen eine Kündigung fest.</p>
          <div className="actions">
            <button
              type="button"
              className="button destructive"
              onClick={async () => {
                if (await remove(c.id, `${c.name} gelöscht`)) location.hash = '#/vertraege';
              }}
            >
              Endgültig löschen
            </button>
            <button type="button" className="button" onClick={close}>Abbrechen</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="facts">
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}
