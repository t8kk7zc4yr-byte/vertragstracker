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
export type Importance = 'necessary' | 'useful' | 'dispensable';

/** Welche gesetzlichen Regeln die Klauselprüfung anwendet. */
export type LawKind = 'general' | 'telecom' | 'insurance' | 'rent' | 'none';

export interface Contract {
  id: string;
  name: string;
  provider: string;
  category: string;

  amountCents: number | null;
  interval: Interval;
  /** Eigener Anteil je Zahlung bei geteilten Kosten; null = alles. */
  ownShareCents: number | null;
  payment: string;

  start: ISODate | null;
  /** Tag des Vertragsschlusses, falls abweichend vom Beginn. */
  signedOn: ISODate | null;
  term: Term;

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
  cancellation: { sentOn: ISODate | null; endsOn: ISODate } | null;
  /** Was zuletzt in den Kalender übernommen wurde. */
  calendar: CalendarCopy | null;

  createdOn: ISODate;
}

export interface CalendarCopy {
  date: ISODate;
  days: number[];
  name: string;
  sequence: number;
}

export const DEFAULT_REMINDER_DAYS = [30, 14, 3];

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
