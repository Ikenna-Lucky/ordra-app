export default function requireTestDatabase() {
  const databaseUrl = process.env.ORDRA_TEST_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('ORDRA_TEST_DATABASE_URL is required for integration tests.');
  }

  const database = new URL(databaseUrl);
  if (
    !['postgres:', 'postgresql:'].includes(database.protocol) ||
    !/(?:^|_)(?:test|qa)$/.test(database.pathname.slice(1))
  ) {
    throw new Error('Use a disposable PostgreSQL database whose name ends in _test or _qa.');
  }
}
