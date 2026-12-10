import { expect, it } from 'vitest';
import { euroInput, inDays, parseEuro } from './format';

it('liest Beträge in üblichen Schreibweisen', () => {
  expect(['34,90', '34.90', '1.234,56', '1.234', '12', '0', ' 9,5 € '].map(parseEuro)).toEqual([3490, 3490, 123456, 123400, 1200, 0, 950]);
  expect(['', 'abc', '-5', '1,234', '1,2,3'].map(parseEuro)).toEqual([null, null, null, null, null]);
  expect(parseEuro(euroInput(123456))).toBe(123456);
});

it('beschreibt Abstände', () => {
  expect(['2026-12-10', '2026-12-11', '2026-12-13', '2026-12-09', '2026-12-01'].map((d) => inDays('2026-12-10', d))).toEqual(['heute', 'morgen', 'in 3 Tagen', 'vor 1 Tag', 'vor 9 Tagen']);
});
