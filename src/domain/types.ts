/** Kalendertag als 'YYYY-MM-DD', bewusst ohne Uhrzeit und Zeitzone. */
export type ISODate = string;

export type Unit = 'days' | 'weeks' | 'months';
export interface Notice {
  n: number;
  unit: Unit;
}

/** Wie der Vertrag läuft und endet. */
export type Term =
  /** Befristet: endet von selbst. */
  | { kind: 'fixed'; endDate: ISODate | null }
  /** Erstlaufzeit, danach Verlängerung, falls nicht gekündigt wird. */
  | {
      kind: 'renewing';
      firstMonths: number | null;
      /** Ende der (aktuellen) Laufzeit; hat Vorrang vor firstMonths. */
      firstEnd: ISODate | null;
      notice: Notice | null;
      renewal: { kind: 'months'; n: number } | { kind: 'open'; notice: Notice };
    }
  /** Unbefristet, kündbar mit Frist zu bestimmten Terminen. */
  | { kind: 'open'; notice: Notice | null; endsAt: 'any' | 'month' | 'quarter' | 'year' };

export type Interval = 'weekly' | 'monthly' | 'quarterly' | 'halfyearly' | 'yearly' | 'once';
/** Wie die Kündigung verschickt wurde. */
export type CancelVia = 'online' | 'email' | 'letter';
export type Importance = 'necessary' | 'useful' | 'dispensable';

/** Welche gesetzlichen Regeln die Klauselprüfung anwendet. */
export type LawKind = 'general' | 'telecom' | 'insurance' | 'rent' | 'none';

export interface Contract {
  id: string;
  name: string;
  provider: string;
  /** Für das Kündigungsschreiben; fehlt bei früher gespeicherten Verträgen. */
  providerAddress?: string;
  providerEmail?: string;
  category: string;

  amountCents: number | null;
  interval: Interval;
  /** Eigener Anteil je Zahlung bei geteilten Kosten; null = alles. */
  ownShareCents: number | null;
  /** Alle Preise, sobald es mehr als einen gab; sonst leer. */
  prices?: Price[];
  payment: string;

  start: ISODate | null;
  /** Tag des Vertragsschlusses, falls abweichend vom Beginn. */
  signedOn: ISODate | null;
  term: Term;
  /** Kostenlose Probezeit vor der bezahlten Laufzeit; `term` beginnt am Tag danach. */
  trial?: Trial | null;

  customerNo: string;
  contractNo: string;
  cancelVia: string;
  notes: string;

  taxRelevant: boolean;
  importance: Importance | null;
  lawKind: LawKind;

  /** Tage vor der Frist; null = Standard. */
  reminderDays: number[] | null;
  quarterlyCheck: boolean;

  /** „Behalten“ für genau diese Frist. */
  keptDeadline: ISODate | null;
  /** Letzter Quartals-Check. */
  reviewedOn: ISODate | null;
  cancellation: Cancellation | null;
  /** Was zuletzt in den Kalender übernommen wurde. */
  calendar: CalendarCopy | null;

  createdOn: ISODate;
}

export type DocKind = 'contract' | 'confirmation' | 'price' | 'proof' | 'other';

/** Angaben zu einer angehängten Datei; liegen verschlüsselt wie ein Vertrag. Der Inhalt liegt getrennt. */
export interface Doc {
  id: string;
  contractId: string;
  kind: DocKind;
  date: ISODate;
  name: string;
  /** MIME-Typ, zum Beispiel application/pdf. */
  type: string;
  /** Größe in Byte, unverschlüsselt. */
  size: number;
  addedAt: string;
}

export interface Price {
  /** Gültig ab; null = seit Vertragsbeginn. */
  from: ISODate | null;
  amountCents: number;
  ownShareCents: number | null;
  interval: Interval;
  /** Vom Anbieter einseitig geändert, nicht selbst gewählt. */
  byProvider?: boolean;
  announcedOn?: ISODate | null;
  /** Trotz Erhöhung behalten. */
  kept?: boolean;
}

export interface Trial {
  /** Letzter kostenloser Tag. */
  end: ISODate;
  /** So viele Tage vorher muss die Kündigung da sein. */
  noticeDays: number;
}

export interface Cancellation {
  sentOn: ISODate | null;
  endsOn: ISODate;
  via?: CancelVia;
  /** Sonderkündigung nach Preiserhöhung: letzter Tag dafür. */
  specialDeadline?: ISODate | null;
  /** Zuletzt beim Anbieter nachgehakt. */
  askedOn?: ISODate | null;
  /** Anbieter hat das Vertragsende bestätigt. */
  confirmedOn?: ISODate | null;
}

export interface CalendarCopy {
  date: ISODate;
  days: number[];
  name: string;
  sequence: number;
}

export const DEFAULT_REMINDER_DAYS = [30, 14, 3];
/** Probezeiten sind kurz, deshalb zählt auch der letzte Tag selbst. */
export const TRIAL_REMINDER_DAYS = [3, 1, 0];

export const CATEGORIES = [
  'Wohnen',
  'Energie',
  'Versicherung',
  'Mobilfunk & Internet',
  'Streaming & Medien',
  'Software & Apps',
  'Fitness & Freizeit',
  'Mobilität',
  'Finanzen',
  'Sonstiges',
];
