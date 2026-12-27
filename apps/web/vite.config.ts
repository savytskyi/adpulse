import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { loadEnv, searchForWorkspaceRoot } from 'vite';

const noticesFile = 'THIRD-PARTY-NOTICES.txt';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const sentryUploadEnabled = command === 'build' && mode !== 'verification' && Boolean(env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG && env.SENTRY_PROJECT);

  return {
    plugins: [
      react(),
      {
        // React Icons only links to the licenses of the icon sets. Some of them must travel with the icons.
        name: 'adpulse-icon-licenses',
        apply: 'build',
        writeBundle({ dir }) {
          appendFileSync(join(dir!, noticesFile), `\n${readFileSync(join(import.meta.dirname, 'licenses/icons.txt'), 'utf8')}`);
        },
      },
      ...(sentryUploadEnabled
        ? [
            sentryVitePlugin({
              authToken: env.SENTRY_AUTH_TOKEN,
              org: env.SENTRY_ORG,
              project: env.SENTRY_PROJECT,
              telemetry: false,
              sourcemaps: {
                assets: ['./dist/**/*'],
              },
            }),
          ]
        : []),
    ],
    // A developer's own `.env` must not change their result.
    ...(mode === 'test' ? { envDir: false as const } : {}),
    build: {
      sourcemap: sentryUploadEnabled,
      license: { fileName: noticesFile },
    },
    server: {
      port: 5173,
      fs: {
        allow: [
          searchForWorkspaceRoot(process.cwd()),
          fileURLToPath(new URL('../api/src/modules/adPulse/conversionOutcomePolicy.ts', import.meta.url)),
          fileURLToPath(new URL('../api/src/modules/adPulse/reportMetricPolicy.ts', import.meta.url)),
          fileURLToPath(new URL('../api/src/modules/adPulse/audienceMovementPolicy.ts', import.meta.url)),
          fileURLToPath(new URL('../api/src/modules/adPulse/accountInterpretationPolicy.ts', import.meta.url)),
        ],
      },
    },
    test: {
      globals: true,
      maxWorkers: 2,
      // Whole-page tests take several seconds on a busy machine.
      testTimeout: 15_000,
      dangerouslyIgnoreUnhandledErrors: false,
      environment: 'jsdom',
      setupFiles: './src/test/setup.ts',
      coverage: {
        provider: 'v8',
        reporter: ['text', 'text-summary', 'html'],
      },
    },
  };
});
