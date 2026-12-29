/** Current date-only API fields use UTC calendar dates, not event times. */
export function isEarlierAccountingDate(candidate: Date, reference: Date): boolean {
  return candidate.toISOString().slice(0, 10) < reference.toISOString().slice(0, 10);
}

/** Invoices and bills due before this are overdue, so the due day itself is still on time. */
export function startOfDay(value: Date): Date {
  const date = new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

/** Reports use this as the cut-off, so the whole end date is included. */
export function startOfNextDay(value: string): Date {
  const date = new Date(value);
  date.setUTCHours(24, 0, 0, 0);
  return date;
}
