import type { Letter } from './cancellation';

/**
 * Geschäftsbrief als PDF, ohne Bibliothek und ohne Server. Die Schrift Helvetica bringt jedes
 * Anzeigeprogramm mit; dafür sind nur die Zeichen westeuropäischer Sprachen möglich (WinAnsi).
 */

/** Zeichenbreiten ab Zeichen 32 in Tausendstel der Schriftgröße. */
const REGULAR = `
  278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556
  1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556
  333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584 750
  556 350 222 556 333 1000 556 556 333 1000 667 333 1000 350 611 350 350 222 222 333 333 350 556 1000 333 1000 500 333 944 350 500 667
  278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 537 333 333 333 365 556 834 834 834 611
  667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611
  556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 549 611 556 556 556 556 500 556 500
`.trim().split(/\s+/).map(Number);
const BOLD = `
  278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611
  975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556
  333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584 750
  556 350 278 556 500 1000 556 556 333 1000 667 333 1000 350 611 350 350 278 278 500 500 350 556 1000 333 1000 556 333 944 350 500 667
  278 333 556 556 556 556 280 556 333 737 370 556 584 333 737 552 400 549 333 333 333 576 556 333 333 333 365 556 834 834 834 611
  722 722 722 722 722 722 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611
  556 556 556 556 556 556 889 556 556 556 556 556 278 278 278 278 611 611 611 611 611 611 611 549 611 611 611 611 611 556 611 556
`.trim().split(/\s+/).map(Number);

/** Zeichen 128 bis 159 der WinAnsi-Tabelle; Lücken als Leerzeichen. */
const HIGH = '€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ';

function code(ch: string): number | null {
  const n = ch.codePointAt(0)!;
  if ((n >= 32 && n < 127) || (n >= 160 && n < 256)) return n;
  const high = HIGH.indexOf(ch);
  return high >= 0 ? 128 + high : null;
}

/** Nicht darstellbare Zeichen verlieren ihren Akzent oder werden zu „?“. */
const encode = (text: string): number[] =>
  [...text.normalize('NFC').replace(/\t/g, ' ')].map((ch) => code(ch) ?? code(ch.normalize('NFD')[0]) ?? 63);

export const unprintable = (text: string): string[] => [
  ...new Set([...text.normalize('NFC').replace(/\s/g, ' ')].filter((ch) => code(ch) === null)),
];

const widthOf = (codes: number[], size: number, bold: boolean) => (codes.reduce((sum, c) => sum + (bold ? BOLD : REGULAR)[c - 32], 0) * size) / 1000;

function wrap(text: string, size: number, bold: boolean, max: number): number[][] {
  const lines: number[][] = [];
  for (const paragraph of text.replace(/\r/g, '').split('\n')) {
    let line: number[] = [];
    for (const word of paragraph.split(' ')) {
      let rest = encode(word);
      const joined = line.length > 0 ? [...line, 32, ...rest] : rest;
      if (widthOf(joined, size, bold) <= max) {
        line = joined;
        continue;
      }
      if (line.length > 0) lines.push(line);
      while (widthOf(rest, size, bold) > max) {
        let n = rest.length;
        while (widthOf(rest.slice(0, n), size, bold) > max) n--;
        lines.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

const MM = 72 / 25.4;
const PAGE = { width: 210 * MM, height: 297 * MM };
const LEFT = 25 * MM;
const TEXT_WIDTH = 165 * MM;
const BOTTOM = 25 * MM;

export interface LetterSheet extends Letter {
  senderName: string;
  senderAddress: string;
  recipient: string;
  /** Fertig formatiertes Datum. */
  date: string;
}

export function letterPdf(l: LetterSheet): Uint8Array<ArrayBuffer> {
  const pages: string[][] = [[]];
  let y = 0;
  const put = (codes: number[], x: number, size: number, bold = false) => {
    const hex = codes.map((c) => c.toString(16).padStart(2, '0')).join('');
    pages.at(-1)!.push(`BT /${bold ? 'B' : 'R'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td <${hex}> Tj ET`);
  };
  /** Ab `top` (in mm von oben) untereinander, bei Bedarf auf einer neuen Seite weiter. */
  const flow = (lines: number[][], leading: number, size: number, bold = false) => {
    for (const line of lines) {
      if (y < BOTTOM) {
        pages.push([]);
        y = PAGE.height - 25 * MM;
      }
      if (line.length > 0) put(line, LEFT, size, bold);
      y -= leading;
    }
  };
  const top = (mm: number) => PAGE.height - mm * MM;
  const clean = (s: string) => s.split('\n').map((p) => p.trim()).filter(Boolean);

  // Maße nach DIN 5008, Form B: Die Anschrift passt in einen Fensterumschlag.
  const sender = [l.senderName.trim(), ...clean(l.senderAddress)];
  y = top(20);
  for (const line of sender) {
    put(encode(line), LEFT + TEXT_WIDTH - widthOf(encode(line), 10, false), 10);
    y -= 13;
  }
  y = top(60);
  const back = wrap(sender.join(', '), 7, false, 80 * MM)[0];
  put(back, LEFT, 7);
  y = top(67);
  flow(clean(l.recipient).flatMap((p) => wrap(p, 11, false, 80 * MM)), 14, 11);
  y = Math.min(top(102), y - 14);
  const date = encode(l.date);
  put(date, LEFT + TEXT_WIDTH - widthOf(date, 11, false), 11);
  y -= 24;
  flow(wrap(l.subject, 11, true, TEXT_WIDTH), 15, 11, true);
  y -= 15;
  flow(wrap(l.body.trim(), 11, false, TEXT_WIDTH), 15, 11);
  y -= 15;
  // Gruß, Platz für die Unterschrift und Name bleiben zusammen.
  if (y - 75 < BOTTOM) y = 0;
  flow([encode('Mit freundlichen Grüßen')], 60, 11);
  flow([encode(l.senderName.trim())], 15, 11);

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (de-DE) >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title <${encode(l.subject).map((c) => c.toString(16).padStart(2, '0')).join('')}> >>`,
    ...pages.flatMap((ops, i) => {
      const stream = ops.join('\n');
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width.toFixed(2)} ${PAGE.height.toFixed(2)}] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Der Text ist reines ASCII, Zeichenzahl und Bytezahl stimmen also überein.
  return new TextEncoder().encode(out);
}
