import { Client } from 'pg';

// The migration role owns the schema objects. The runtime can use application
// data but cannot change the schema or edit the migration and maintenance history.
export async function grantRuntimeDatabaseAccess(databaseUrl: string, role: string) {
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    const { rows: [{ identifier }] } = await client.query<{ identifier: string }>(
      'SELECT quote_ident($1) AS identifier', [role],
    );
    await client.query('BEGIN');
    await client.query(`GRANT USAGE ON SCHEMA public TO ${identifier}`);
    await client.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${identifier}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${identifier}`);
    await client.query(`REVOKE ALL ON public."_prisma_migrations", public."ReleaseMaintenance" FROM ${identifier}`);
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
}
