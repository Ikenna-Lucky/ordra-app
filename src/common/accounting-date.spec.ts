import { isEarlierAccountingDate } from './accounting-date';

describe('Accounting date order', () => {
  it.each([
    ['2026-10-17T00:00:00.000Z', '2026-10-17T14:30:00.000Z', false],
    ['2026-10-17T00:00:00.000Z', '2026-10-17T23:59:59.999Z', false],
    ['2026-10-16T23:59:59.999Z', '2026-10-17T00:00:00.000Z', true],
    ['2026-10-18T00:00:00.000Z', '2026-10-17T14:30:00.000Z', false],
    ['2026-10-17T00:00:00.000Z', '2026-10-17T00:00:00.000Z', false],
  ])('compares %s with %s by calendar date', (candidate, reference, expected) => {
    expect(isEarlierAccountingDate(new Date(candidate), new Date(reference))).toBe(expected);
  });
});
