/** Current date-only API fields use UTC calendar dates, not event times. */
export function isEarlierAccountingDate(candidate: Date, reference: Date): boolean {
  return candidate.toISOString().slice(0, 10) < reference.toISOString().slice(0, 10);
}
