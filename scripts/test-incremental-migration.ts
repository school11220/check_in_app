import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) { console.log('TEST_DATABASE_URL is not configured; incremental migration test skipped.'); return; }
  if (!['localhost', '127.0.0.1', '::1'].includes(new URL(url).hostname)) throw Error('Migration test requires disposable local PostgreSQL');
  const schema = `migration_${randomUUID().replaceAll('-', '')}`;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    // Minimal pre-existing columns touched by this incremental migration.
    await client.query('CREATE TABLE "Ticket" ("id" TEXT PRIMARY KEY, "eventId" TEXT, "status" TEXT); CREATE TABLE "Review" ("id" TEXT PRIMARY KEY)');
    await client.query(readFileSync(new URL('../prisma/migrations/20261128140000_reliable_checkout/migration.sql', import.meta.url), 'utf8'));
    const columns = await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', [schema, 'Ticket']);
    assert.ok(columns.rows.some(row => row.column_name === 'holdExpiresAt'));
    assert.ok(columns.rows.some(row => row.column_name === 'refundPending'));
    const tables = await client.query('SELECT table_name FROM information_schema.tables WHERE table_schema = $1', [schema]);
    for (const table of ['CheckoutIntent', 'RegistrationRequest', 'RefundRequest', 'WaitlistEntry', 'EventSurvey', 'SurveyResponse']) assert.ok(tables.rows.some(row => row.table_name === table));
    console.log('Incremental checkout migration applies successfully to an existing database schema.');
  } finally {
    await client.query('SET search_path TO public');
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
