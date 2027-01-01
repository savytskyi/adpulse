import * as dotenv from 'dotenv';
import { defineConfig, env } from 'prisma/config';

dotenv.config({ quiet: true });

// Plain Prisma commands, such as `db:migrate:prod`, pass no other check of the mode. This is the rule of
// src/config/deployment.ts, which cannot be imported: the images have this file without the sources. Generating the client
// opens no database.
const mode = process.env.ADPULSE_DEPLOYMENT?.trim();
if (mode && mode !== 'self-hosted' && mode !== 'hosted' && process.argv[2] !== 'generate') {
  throw new Error('ADPULSE_DEPLOYMENT must be self-hosted or hosted');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  // Generating the client reads only the schema. Commands that open a database still need the URL.
  ...(process.env.DATABASE_URL ? {
    datasource: {
      url: env('DATABASE_URL'),
      ...(process.env.SHADOW_DATABASE_URL
        ? { shadowDatabaseUrl: env('SHADOW_DATABASE_URL') }
        : {}),
    },
  } : {}),
});
