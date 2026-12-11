import { addDays, addMonths } from './dates';
import type { Contract, ISODate, LawKind, Notice } from './types';

/**
 * Regelbasierte Prüfung von Laufzeit, Verlängerung und Kündigungsfrist.
 * Stand der Vorschriften: gesetze-im-internet.de, abgerufen am 10.12.2026.
 * § 309 Nr. 9 BGB a. F. (Verträge vor dem 01.03.2022) ist nach Sekundärquellen abgebildet.
 */

export const LAW_KINDS: Record<LawKind, string> = {
  general: 'Abo, Dienst oder Lieferung (auch Strom, Gas)',
  telecom: 'Mobilfunk, Internet, Festnetz',
  insurance: 'Versicherung',
  rent: 'Wohnung zur Miete',
  none: 'Nicht prüfen',
};

export interface Finding {
  level: 'problem' | 'info' | 'ok';
  title: string;
  text: string;
  norm: string;
  url: string;
}

const URLS = {
  agb: 'https://www.gesetze-im-internet.de/bgb/__309.html',
  tkg: 'https://www.gesetze-im-internet.de/tkg_2021/__56.html',
  vvg: 'https://www.gesetze-im-internet.de/vvg_2008/__11.html',
  rent: 'https://www.gesetze-im-internet.de/bgb/__573c.html',
  fixedRent: 'https://www.gesetze-im-internet.de/bgb/__575.html',
};

/** Ab diesem Tag gilt § 309 Nr. 9 BGB n. F. (Art. 229 § 60 EGBGB). */
const NEW_RULES_FROM: ISODate = '2022-03-01';

/** Im Zweifel zugunsten der Klausel: 31 Tage gelten noch als ein Monat, 92 Tage als drei. */
function longerThan(n: Notice, months: 1 | 3): boolean {
  if (n.unit === 'months') return n.n > months;
  return n.n * (n.unit === 'weeks' ? 7 : 1) > (months === 1 ? 31 : 92);
}

const shorterThanMonth = (n: Notice) => (n.unit === 'months' ? n.n < 1 : n.n * (n.unit === 'weeks' ? 7 : 1) < 28);

/** Ist die Erstlaufzeit länger als `months`? null, wenn sie nicht bekannt ist. */
function firstTermExceeds(c: Contract, months: number): boolean | null {
  if (c.term.kind !== 'renewing') return null;
  if (c.term.firstMonths) return c.term.firstMonths > months;
  // firstEnd kann auch das Ende einer bereits verlängerten Laufzeit sein, sagt also nichts Sicheres.
  return c.term.firstEnd && c.start && addMonths(c.start, months) >= addDays(c.term.firstEnd, 1) ? false : null;
}

export function checkClauses(c: Contract): Finding[] {
  const t = c.term;
  const out: Finding[] = [];
  const add = (level: Finding['level'], title: string, text: string, norm: string, url: string) =>
    out.push({ level, title, text, norm, url });

  if (c.lawKind === 'none') return out;

  if (c.lawKind === 'general' || c.lawKind === 'telecom') {
    const telecom = c.lawKind === 'telecom';
    const signed = c.signedOn ?? c.start;
    const old = signed !== null && signed < NEW_RULES_FROM;
    const version = old ? 'BGB a. F.' : 'BGB';
    if (!signed) {
      add('info', 'Vertragsschluss unbekannt', 'Ohne Datum prüft die App nach den Regeln für Verträge ab dem 01.03.2022.', 'Art. 229 § 60 EGBGB', 'https://www.gesetze-im-internet.de/bgbeg/art_229__60.html');
    }
    if (t.kind !== 'renewing') return out;

    if (firstTermExceeds(c, 24)) {
      add(
        'problem',
        'Erstlaufzeit über zwei Jahre',
        telecom ? 'Die anfängliche Laufzeit darf bei Verbraucherverträgen 24 Monate nicht überschreiten.' : 'Eine Bindung von mehr als zwei Jahren ist in AGB unwirksam.',
        telecom ? '§ 56 Abs. 1 TKG' : `§ 309 Nr. 9 a ${version}`,
        telecom ? URLS.tkg : URLS.agb,
      );
    }

    if (t.renewal.kind === 'months' && t.renewal.n > 1) {
      if (telecom) {
        add('problem', 'Feste Verlängerung bindet dich nicht', 'Nach Ablauf der Erstlaufzeit darfst du jederzeit mit einem Monat Frist kündigen, auch wenn der Vertrag etwas anderes sagt.', '§ 56 Abs. 3 TKG', URLS.tkg);
      } else if (!old) {
        add('problem', `Verlängerung um jeweils ${t.renewal.n} Monate`, 'In AGB darf sich der Vertrag nur auf unbestimmte Zeit verlängern und muss dann jederzeit mit höchstens einem Monat Frist kündbar sein.', `§ 309 Nr. 9 b ${version}`, URLS.agb);
      } else if (t.renewal.n > 12) {
        add('problem', 'Verlängerung um mehr als ein Jahr', 'Auch für ältere Verträge war in AGB höchstens ein Jahr Verlängerung zulässig.', `§ 309 Nr. 9 b ${version}`, URLS.agb);
      }
    }
    if (t.renewal.kind === 'open' && longerThan(t.renewal.notice, 1) && (telecom || !old)) {
      add('problem', 'Frist nach der Verlängerung zu lang', 'Nach der Verlängerung genügt höchstens ein Monat Kündigungsfrist.', telecom ? '§ 56 Abs. 3 TKG' : `§ 309 Nr. 9 b ${version}`, telecom ? URLS.tkg : URLS.agb);
    }
    if (t.notice && longerThan(t.notice, old ? 3 : 1)) {
      add('problem', 'Kündigungsfrist zu lang', old ? 'In älteren Verträgen waren in AGB höchstens drei Monate zulässig.' : 'Zum Ende der Erstlaufzeit darf die Frist in AGB höchstens einen Monat betragen.', `§ 309 Nr. 9 c ${version}`, URLS.agb);
    }
  }

  if (c.lawKind === 'insurance' && t.kind !== 'fixed') {
    if (t.kind === 'renewing' && t.renewal.kind === 'months' && t.renewal.n > 12) {
      add('problem', 'Verlängerung um mehr als ein Jahr', 'Eine automatische Verlängerung ist unwirksam, soweit sie jeweils über ein Jahr hinausgeht.', '§ 11 Abs. 1 VVG', URLS.vvg);
    }
    if (t.notice && (longerThan(t.notice, 3) || shorterThanMonth(t.notice))) {
      add('problem', 'Ungewöhnliche Kündigungsfrist', 'Die Frist muss zwischen einem und drei Monaten liegen und für beide Seiten gleich sein. Für einzelne Sparten gelten Sonderregeln.', '§ 11 Abs. 3 VVG', URLS.vvg);
    }
    if (firstTermExceeds(c, 36)) {
      add('info', 'Früher kündbar', 'Bei mehr als drei Jahren Laufzeit kannst du zum Schluss des dritten und jedes folgenden Jahres mit drei Monaten Frist kündigen.', '§ 11 Abs. 4 VVG', URLS.vvg);
    }
  }

  if (c.lawKind === 'rent') {
    if (t.kind === 'open') {
      if (t.notice && longerThan(t.notice, 3)) {
        add('problem', 'Kündigungsfrist zu lang', 'Als Mieter genügen dir drei Monate. Eine längere Frist zu deinen Lasten ist unwirksam.', '§ 573c Abs. 1, 4 BGB', URLS.rent);
      }
      add('info', 'Dritter Werktag genügt', 'Die Kündigung kann bis zum dritten Werktag eines Monats zum Ablauf des übernächsten Monats eingehen. Die App rechnet vorsichtiger und nennt dir den Monatsletzten davor.', '§ 573c Abs. 1 BGB', URLS.rent);
    } else {
      add('info', 'Befristung prüfen', 'Ein Mietvertrag über Wohnraum darf nur aus bestimmten, schriftlich mitgeteilten Gründen befristet werden. Ob ein Grund vorliegt, kann die App nicht beurteilen.', '§ 575 BGB', URLS.fixedRent);
    }
  }

  if (!out.some((f) => f.level === 'problem')) {
    out.unshift({ level: 'ok', title: 'Nichts Auffälliges gefunden', text: 'Laufzeit, Verlängerung und Frist liegen nach deinen Angaben im üblichen gesetzlichen Rahmen.', norm: '', url: '' });
  }
  return out;
}

/** Ab diesem Tag darf ein vorformulierter Vertrag keine strengere Form als Textform verlangen (Art. 229 § 37 EGBGB). */
const TEXT_FORM_FROM: ISODate = '2016-10-01';

/** Welche Form die Kündigung braucht. `paper`: nur mit Unterschrift auf Papier wirksam. */
export function cancelForm(c: Contract): { paper: boolean; text: string; norm: string; url: string } {
  if (c.lawKind === 'rent') {
    return {
      paper: true,
      text: 'Eine Wohnung kündigst du nur mit Unterschrift auf Papier wirksam. E-Mail, Fax oder Scan genügen nicht. Stehen mehrere im Mietvertrag, müssen alle unterschreiben.',
      norm: '§ 568 Abs. 1, § 126 BGB',
      url: 'https://www.gesetze-im-internet.de/bgb/__568.html',
    };
  }
  if (c.lawKind === 'none') {
    return {
      paper: false,
      text: 'Welche Form nötig ist, hängt vom Vertrag ab. Ein unterschriebener Brief ist der sichere Weg, bei Arbeitsverträgen ist er Pflicht.',
      norm: '§ 623 BGB',
      url: 'https://www.gesetze-im-internet.de/bgb/__623.html',
    };
  }
  const signed = c.signedOn ?? c.start;
  return {
    paper: false,
    text:
      signed && signed < TEXT_FORM_FROM
        ? 'Dein Vertrag ist von vor Oktober 2016 und darf eine Unterschrift verlangen. Schau nach oder schick einen unterschriebenen Brief.'
        : `${signed ? 'Bei' : 'Ist der Vertrag von Oktober 2016 oder später, genügt bei'} vorformulierten Verbraucherverträgen${signed ? ' genügt' : ''} eine E-Mail, auch wenn der Vertrag einen Brief verlangt.`,
    norm: '§ 309 Nr. 13 BGB',
    url: URLS.agb,
  };
}

const noticeText = (n: Notice | null) =>
  n ? `${n.n} ${{ days: 'Tag(e)', weeks: 'Woche(n)', months: 'Monat(e)' }[n.unit]}` : 'unbekannt';

/** Text zum Einfügen in Claude, ohne Namen, Nummern und Notizen. */
export function claudePrompt(c: Contract): string {
  const t = c.term;
  const facts = [`Vertragsart: ${LAW_KINDS[c.lawKind]}`, `Vertragsschluss: ${c.signedOn ?? c.start ?? 'unbekannt'}`, `Beginn: ${c.start ?? 'unbekannt'}`];
  if (t.kind === 'fixed') facts.push(`Befristet bis: ${t.endDate ?? 'unbekannt'}`);
  if (t.kind === 'open') facts.push(`Unbefristet, Kündigungsfrist: ${noticeText(t.notice)}, Kündigungstermin: ${{ any: 'jederzeit', month: 'Monatsende', quarter: 'Quartalsende', year: 'Jahresende' }[t.endsAt]}`);
  if (t.kind === 'renewing') {
    facts.push(
      `Erstlaufzeit: ${t.firstMonths ? `${t.firstMonths} Monate` : `endet am ${t.firstEnd ?? 'unbekannt'}`}`,
      `Kündigungsfrist zum Laufzeitende: ${noticeText(t.notice)}`,
      t.renewal.kind === 'months' ? `Verlängerung: jeweils um ${t.renewal.n} Monate` : `Verlängerung: unbefristet, dann kündbar mit ${noticeText(t.renewal.notice)} Frist`,
    );
  }
  return [
    'Prüfe bitte, ob die folgende Vertragsklausel nach deutschem Recht wirksam ist. Ich bin Verbraucher.',
    'Nenne die einschlägigen Vorschriften und aktuelle Rechtsprechung mit Fundstelle, die Rechtsfolge einer Unwirksamkeit und wann ich frühestens kündigen kann. Kennzeichne, was unsicher ist.',
    '',
    ...facts.map((f) => `- ${f}`),
    '',
    'Wortlaut der Klausel:',
    '[hier einfügen]',
  ].join('\n');
}
