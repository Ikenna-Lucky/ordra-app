import { financialYearStart, monthlyPeriods } from './monthly-periods';

const day = (date: Date) => date.toISOString().slice(0, 10);

describe('Monthly periods', () => {
  it.each([
    [1, '2026-12-29T10:00:00Z', '2026-01-01'],
    [4, '2026-12-29T10:00:00Z', '2026-04-01'],
    [4, '2027-03-31T23:59:59Z', '2026-04-01'],
    [4, '2027-04-01T00:00:00Z', '2027-04-01'],
    [12, '2026-12-01T00:00:00Z', '2026-12-01'],
  ])('starts the year in month %i when today is %s', (month, today, start) => {
    expect(day(financialYearStart(month, new Date(today)))).toBe(start);
  });

  it('makes 12 whole months with no gaps, in a leap year too', () => {
    const periods = monthlyPeriods(new Date('2027-04-01T00:00:00Z'));
    expect(periods).toHaveLength(12);
    expect(periods[0]).toMatchObject({ name: 'April 2027' });
    expect(day(periods[10].periodEnd)).toBe('2028-02-29');
    expect(day(periods[11].periodEnd)).toBe('2028-03-31');
    for (let i = 1; i < 12; i++) {
      const gap = periods[i].periodStart.getTime() - periods[i - 1].periodEnd.getTime();
      expect(gap).toBe(24 * 60 * 60 * 1000);
    }
  });

  it('finishes a part month first, then uses whole months', () => {
    const [first, second] = monthlyPeriods(new Date('2027-01-16T00:00:00Z'));
    expect([day(first.periodStart), day(first.periodEnd)]).toEqual(['2027-01-16', '2027-01-31']);
    expect([day(second.periodStart), day(second.periodEnd)]).toEqual(['2027-02-01', '2027-02-28']);
  });
});
