import { useState } from 'react';
import { calendarTodos } from '../domain/calendar';
import { confirmationDue, deadlineOfCancellation } from '../domain/cancellation';
import { costSummary, yearlyCents } from '../domain/costs';
import { openIncrease } from '../domain/price';
import { backupDue } from '../domain/plan';
import { addDays, daysBetween, workdayOnOrBefore } from '../domain/dates';
import { keyDate, outlook, quarterlyCheckDue, recentlyMissed, reminderDays, status, type Outlook } from '../domain/outlook';
import type { Contract, ISODate } from '../domain/types';
import { useBackup } from './BackupDialogs';
import { CalendarDialog } from './CalendarDialog';
import { CancelDialog } from './CancelDialog';
import { ConfirmedDialog, FollowUpDialog } from './ConfirmationDialogs';
import { day, dayLong, euro, euroRound, inDays, priceText } from './format';
import { Icon } from './Icon';
import { IncreaseNotice } from './IncreaseNotice';
import { useVault } from './vault-context';

const SOON_DAYS = 120;

export function Home() {
  const { contracts, today, save, prefs: { lastBackup }, remote, sync } = useVault();
  const { backUp, backupDialog } = useBackup();
  const [cancelling, setCancelling] = useState<Contract | null>(null);
  const [asking, setAsking] = useState<{ c: Contract; what: 'confirmed' | 'followUp' } | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const dated = contracts
    .flatMap((c) => {
      const key = keyDate(c, today);
      return key && c.keptDeadline !== key.date ? [{ c, ...key, left: daysBetween(today, key.date) }] : [];
    })
    .sort((a, b) => a.left - b.left);
  const isDue = (d: (typeof dated)[number]) => d.left <= Math.max(0, ...reminderDays(d.c, today));
  const due = dated.filter(isDue);
  const soon = dated.filter((d) => !isDue(d) && d.left <= SOON_DAYS);
  const missed = contracts.flatMap((c) => {
    const m = recentlyMissed(c, today);
    return m ? [{ c, m }] : [];
  });
  const quarterly = contracts.filter((c) => quarterlyCheckDue(c, today)).sort((a, b) => yearlyCents(b) - yearlyCents(a));
  const calendar = calendarTodos(contracts, today);
  const incomplete = contracts.filter((c) => status(c, today) === 'active' && outlook(c, today).kind === 'incomplete');
  const costs = costSummary(contracts, today);
  const unconfirmed = contracts.filter((c) => confirmationDue(c, today));
  const increases = contracts.flatMap((c) => {
    const increase = openIncrease(c, today);
    return increase ? [{ c, increase }] : [];
  });
  const decisions = increases.length + due.length + missed.length + unconfirmed.length;

  if (contracts.length === 0) {
    return (
      <div className="empty">
        <h1>Noch keine Verträge</h1>
        <p>Fang mit dem an, dessen Frist du am ehesten vergisst. Name und Kosten genügen für den Anfang.</p>
        {remote && sync.state === 'busy' && <p className="hint">Der Server wird gerade nach deinen Verträgen gefragt …</p>}
        <a className="button primary" href="#/neu">Ersten Vertrag anlegen</a>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>{decisions === 0 ? 'Gerade nichts zu entscheiden' : decisions === 1 ? 'Eine Entscheidung steht an' : `${decisions} Entscheidungen stehen an`}</h1>
          <p className="hint">{dayLong(today)}</p>
        </div>
        <a className="button primary" href="#/neu"><Icon name="plus" />Vertrag</a>
      </header>

      {missed.map(({ c, m }) => (
        <article key={c.id} className="decision urgent">
          <h2><a href={`#/vertrag/${c.id}`}>{c.name}</a></h2>
          <p>
            <strong>Frist verstrichen.</strong> Die Kündigung hätte bis {dayLong(m.deadline)} eingehen müssen. {afterMissed(outlook(c, today))}
          </p>
          <div className="actions">
            <button type="button" className="button" onClick={() => save([{ ...c, keptDeadline: m.deadline }])}>Verstanden</button>
          </div>
        </article>
      ))}

      {unconfirmed.map((c) => {
        const deadline = deadlineOfCancellation(c);
        const open = deadline !== null && deadline >= today;
        return (
          <article key={c.id} className={open && daysBetween(today, deadline) <= 3 ? 'decision urgent' : 'decision'}>
            <h2><a href={`#/vertrag/${c.id}`}>{c.name}</a></h2>
            <p>
              <strong>Kündigung noch nicht bestätigt.</strong> Verschickt am {day(c.cancellation!.sentOn!)}
              {c.cancellation!.askedOn && `, nachgehakt am ${day(c.cancellation!.askedOn)}`}.
              {open && ` Kündigen kannst du noch bis ${dayLong(deadline)}, falls sie nicht angekommen ist.`}
            </p>
            <div className="actions">
              <button type="button" className="button primary" onClick={() => setAsking({ c, what: 'confirmed' })}>Bestätigung eintragen</button>
              <button type="button" className="button" onClick={() => setAsking({ c, what: 'followUp' })}>Nachhaken</button>
            </div>
          </article>
        );
      })}

      {increases.map(({ c, increase }) => <IncreaseNotice key={c.id} contract={c} increase={increase} heading onCancel={() => setCancelling(c)} />)}

      {due.map((d) => (
        <Decision key={d.c.id} c={d.c} date={d.date} kind={d.kind} left={d.left} today={today} onCancel={() => setCancelling(d.c)} onKeep={() => save([{ ...d.c, keptDeadline: d.date }], d.kind === 'ends' ? 'Als gesehen gemerkt' : `${d.c.name} bleibt, nächste Warnung zur folgenden Frist`)} />
      ))}

      {calendar.length > 0 && (
        <section className="task">
          <div>
            <h2>Kalender stimmt nicht mehr</h2>
            <p>{calendar.map((c) => c.name).join(', ')}: {calendar.length === 1 ? 'Dieser Termin fehlt oder ist' : 'Diese Termine fehlen oder sind'} veraltet.</p>
          </div>
          <button type="button" className="button" onClick={() => setCalendarOpen(true)}>Kalender anpassen</button>
        </section>
      )}

      {backupDue(contracts, today, lastBackup) && (
        <section className="task">
          <div>
            <h2>Sicherung fällig</h2>
            <p>{lastBackup ? `Deine letzte Sicherungsdatei ist vom ${day(lastBackup)}.` : 'Du hast noch keine Sicherungsdatei.'} Sie ist verschlüsselt und öffnet sich nur mit deiner Passphrase oder dem Wiederherstellungsschlüssel.</p>
          </div>
          <button type="button" className="button" onClick={backUp}>Jetzt sichern</button>
        </section>
      )}

      {incomplete.length > 0 && (
        <section className="task">
          <div>
            <h2>Ohne Erinnerung</h2>
            <p>Hier fehlen Angaben, deshalb kann die App dich nicht warnen.</p>
            <ul className="plain">
              {incomplete.map((c) => {
                const o = outlook(c, today);
                return (
                  <li key={c.id}>
                    <a href={`#/bearbeiten/${c.id}`}>{c.name}</a>
                    <span className="hint"> {o.kind === 'incomplete' && `${o.missing.join(' und ')} ergänzen`}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {quarterly.length > 0 && (
        <section className="block">
          <div className="block-head">
            <h2>Quartals-Check</h2>
            <button type="button" className="link" onClick={() => save(quarterly.map((c) => ({ ...c, reviewedOn: today })), 'Quartals-Check erledigt')}>Alle behalten</button>
          </div>
          <p className="hint">Laufend kündbar. Brauchst du sie noch?</p>
          <ul className="rows">
            {quarterly.map((c) => {
              const o = outlook(c, today);
              return (
                <li key={c.id} className="check-row">
                  <div>
                    <a href={`#/vertrag/${c.id}`}>{c.name}</a>
                    <span className="hint">{euro(yearlyCents(c) / 12)} im Monat{o.kind === 'anytime' && `, frühestens zum ${day(o.end)}`}</span>
                  </div>
                  <div className="row-actions">
                    <button type="button" className="button small" aria-label={`${c.name} behalten`} onClick={() => save([{ ...c, reviewedOn: today }])}>Behalten</button>
                    <button type="button" className="button small" aria-label={`${c.name} kündigen`} onClick={() => setCancelling(c)}>Kündigen</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {soon.length > 0 && (
        <section className="block">
          <h2>Demnächst</h2>
          <ul className="rows">
            {soon.map(({ c, date, kind }) => (
              <li key={c.id}>
                <a className="row-link" href={`#/vertrag/${c.id}`}>
                  <span>{c.name}</span>
                  <span className="hint">{{ ends: 'Endet', trial: 'Probezeit, Kündigungsfrist', deadline: 'Kündigungsfrist' }[kind]} {inDays(today, date)}</span>
                  <span className="num">{day(date)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <a className="cost-line" href="#/kosten">
        <span>Laufende Kosten</span>
        <strong>{euroRound(costs.yearly / 12)} im Monat</strong>
        <span className="hint">{euroRound(costs.yearly)} im Jahr</span>
        <Icon name="next" />
      </a>

      {cancelling && <CancelDialog contract={cancelling} onClose={() => setCancelling(null)} />}
      {asking?.what === 'confirmed' && <ConfirmedDialog contract={asking.c} onClose={() => setAsking(null)} />}
      {asking?.what === 'followUp' && <FollowUpDialog contract={asking.c} onClose={() => setAsking(null)} />}
      {calendarOpen && <CalendarDialog contracts={calendar} onClose={() => setCalendarOpen(false)} />}
      {backupDialog}
    </>
  );
}

function afterMissed(o: Outlook): string {
  if (o.kind === 'deadline') return `Der Vertrag läuft jetzt bis ${day(o.end)}.`;
  if (o.kind === 'anytime') return `Du kannst aber weiter kündigen, frühestens zum ${day(o.end)}.`;
  return '';
}

function Decision({ c, date, kind, left, today, onKeep, onCancel }: {
  c: Contract; date: ISODate; kind: 'deadline' | 'trial' | 'ends'; left: number; today: ISODate; onKeep: () => void; onCancel: () => void;
}) {
  const o = outlook(c, today);
  const days = reminderDays(c, today);
  const urgent = left <= (kind === 'trial' ? 1 : Math.min(...days, 3));
  const workday = workdayOnOrBefore(date);
  return (
    <article className={urgent ? 'decision urgent' : 'decision'}>
      <div className="decision-top">
        <div>
          <h2><a href={`#/vertrag/${c.id}`}>{c.name}</a></h2>
          <p className="hint">{[c.provider, kind === 'trial' ? 'kostenlose Probezeit' : c.amountCents !== null && `${euro(yearlyCents(c) / 12)} im Monat`].filter(Boolean).join(', ')}</p>
        </div>
        <p className="countdown">{left === 0 ? 'heute' : left === 1 ? 'morgen' : <><strong>{left}</strong> Tage</>}</p>
      </div>
      <Track left={left} days={days} />
      {kind === 'ends' ? (
        <p>Der Vertrag endet am <strong>{dayLong(date)}</strong> von selbst. Kümmere dich um Ersatz, falls du ihn brauchst.</p>
      ) : kind === 'trial' ? (
        <p>
          Kündige bis <strong>{dayLong(date)}</strong>, wenn du es nicht behalten willst. {o.kind === 'deadline' && trialConsequence(c, o)}
        </p>
      ) : (
        <p>
          Die Kündigung muss bis <strong>{dayLong(date)}</strong> beim Anbieter sein.
          {workday !== date && (workday >= today ? ` Das ist kein Werktag, plane den Eingang bis ${day(workday)} ein.` : ' Das ist kein Werktag, kündige deshalb am besten heute online.')}{' '}
          {o.kind === 'deadline' && consequence(c, o)}
        </p>
      )}
      <div className="actions">
        {kind === 'ends' ? (
          <button type="button" className="button" onClick={onKeep}>Verstanden</button>
        ) : (
          <>
            <button type="button" className="button" onClick={onKeep}>Behalten</button>
            <button type="button" className="button primary" onClick={onCancel}>Kündigen</button>
          </>
        )}
      </div>
    </article>
  );
}

function trialConsequence(c: Contract, o: Extract<Outlook, { kind: 'deadline' }>): string {
  const price = priceText(c);
  const from = day(addDays(o.end, 1));
  return `Sonst ${price ? `kostet es ab ${from} ${price}` : `wird es ab ${from} kostenpflichtig`}${o.renewsUntil ? `, mindestens bis ${day(o.renewsUntil)}` : ''}.`;
}

function consequence(c: Contract, o: Extract<Outlook, { kind: 'deadline' }>): string {
  if (!o.renewsUntil) return `Sonst läuft er nach dem ${day(o.end)} unbefristet weiter und ist dann laufend kündbar.`;
  const extra = (yearlyCents(c) * daysBetween(o.end, o.renewsUntil)) / 365;
  return `Sonst verlängert er sich bis ${day(o.renewsUntil)}${extra > 0 ? `, das kostet rund ${euroRound(extra)}` : ''}.`;
}

/** Strecke von der ersten Erinnerung bis zur Frist; die Zahlen dazu stehen im Text der Karte. */
function Track({ left, days }: { left: number; days: number[] }) {
  const span = Math.max(...days, 1);
  const at = (d: number) => `${((span - Math.min(d, span)) / span) * 100}%`;
  return (
    <div className="track" aria-hidden="true">
      <div className="track-line"><div className="track-done" style={{ width: at(left) }} /></div>
      {days.filter((d) => d > 0).map((d) => (
        <span key={d} className={d >= left ? 'tick past' : 'tick'} style={{ left: at(d) }}><i />{d}</span>
      ))}
      <span className="tick end" style={{ left: '100%' }}><i />Frist</span>
      <b className="now" style={{ left: at(left) }} />
    </div>
  );
}
