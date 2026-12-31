// Period dates are UTC calendar dates, like the dates on the period form.

/** The first day of the financial year that includes today. */
export function financialYearStart(startMonth: number, today: Date) {
  const start = new Date(Date.UTC(today.getUTCFullYear(), startMonth - 1, 1));
  if (start > today) start.setUTCFullYear(start.getUTCFullYear() - 1);
  return start;
}

export function monthlyPeriods(start: Date, count = 12) {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();

  return Array.from({ length: count }, (_, index) => {
    const periodStart = index === 0 ? start : new Date(Date.UTC(year, month + index, 1));
    return {
      name: periodStart.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }),
      periodStart,
      // Day 0 is the last day of the month before.
      periodEnd: new Date(Date.UTC(year, month + index + 1, 0)),
    };
  });
}
