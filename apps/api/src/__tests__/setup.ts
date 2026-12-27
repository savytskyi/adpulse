import {
  clearImmediate as realClearImmediate,
  clearInterval as realClearInterval,
  clearTimeout as realClearTimeout,
  setImmediate as realSetImmediate,
  setInterval as realSetInterval,
  setTimeout as realSetTimeout,
} from 'node:timers';
import { bindTestServersToLoopback } from './helpers/loopbackServers';
import { BLOCKED_TEST_DATABASE_URL } from './helpers/testDatabaseSafety';

bindTestServersToLoopback();

process.env.DATABASE_URL = BLOCKED_TEST_DATABASE_URL;
process.env.AD_PULSE_TOKEN_ENCRYPTION_KEY = 'test-token-encryption-key';
// Email counts as set up, so tests of email delivery reach their mocked sender. Nothing is sent.
process.env.MAILGUN_API_KEY = 'test-mailgun-key';
process.env.MAILGUN_DOMAIN = 'mail.example.test';
process.env.MAILGUN_URL = 'http://127.0.0.1:1';
// Providers that an installation has to opt in to. Their tests use recorded answers.
process.env.ADPULSE_LINKEDIN_ADS_ENABLED = 'true';
process.env.ADPULSE_YOUTUBE_ENABLED = 'true';

beforeEach(restoreRealTimerGlobals);
afterEach(restoreRealTimerGlobals);

function restoreRealTimerGlobals() {
  const globals = globalThis as typeof globalThis & {
    clearImmediate?: typeof realClearImmediate;
    clearInterval?: typeof realClearInterval;
    clearTimeout?: typeof realClearTimeout;
    setImmediate?: typeof realSetImmediate;
    setInterval?: typeof realSetInterval;
    setTimeout?: typeof realSetTimeout;
  };

  globals.clearImmediate ??= realClearImmediate;
  globals.clearInterval ??= realClearInterval;
  globals.clearTimeout ??= realClearTimeout;
  globals.setImmediate ??= realSetImmediate;
  globals.setInterval ??= realSetInterval;
  globals.setTimeout ??= realSetTimeout;

  jest.useRealTimers();

  globals.clearImmediate ??= realClearImmediate;
  globals.clearInterval ??= realClearInterval;
  globals.clearTimeout ??= realClearTimeout;
  globals.setImmediate ??= realSetImmediate;
  globals.setInterval ??= realSetInterval;
  globals.setTimeout ??= realSetTimeout;
}
