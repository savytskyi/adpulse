import * as dotenv from 'dotenv';
import { defineConfig, env } from 'prisma/config';

dotenv.config({ quiet: true });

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
