type Env = NodeJS.ProcessEnv;

/** What is wrong with the mode, or null. Without one, or with a blank one, an installation is self-hosted. */
export function findDeploymentProblem(env: Env = process.env): string | null {
  const mode = env.ADPULSE_DEPLOYMENT?.trim();
  return !mode || mode === 'self-hosted' || mode === 'hosted' ? null : 'ADPULSE_DEPLOYMENT must be self-hosted or hosted';
}

/** Everything that starts, migrates or maintains calls this before it opens the database. `isSelfHosted` would take a misspelled `hosted` for self-hosted. */
export function assertDeploymentMode(env: Env = process.env): void {
  const problem = findDeploymentProblem(env);
  if (problem) throw new Error(problem);
}

/**
 * The first line of every command in `src/scripts` that an operator runs. It writes the reason itself, because the logger
 * redacts messages.
 */
export function exitOnDeploymentProblem(env: Env = process.env): void {
  const problem = findDeploymentProblem(env);
  if (!problem) return;
  process.stderr.write(`${problem}\n`);
  process.exit(1);
}

/** Self-hosted is the default. Only the exact value `hosted` turns the hosted service on. */
export function isSelfHosted(env: Env = process.env): boolean {
  return env.ADPULSE_DEPLOYMENT?.trim() !== 'hosted';
}

/**
 * Data that became too old is only counted until the operator turns deletion on. An update must never remove records of
 * an existing installation without a decision.
 */
export function isRetentionEnforced(env: Env = process.env): boolean {
  return env.ADPULSE_PROVIDER_RETENTION?.trim().toLowerCase() === 'enforce';
}

/** The data rules of these providers need the daily deletion of old data, so credentials alone never turn them on. */
export const optInProviders = [
  { provider: 'linkedin', setting: 'ADPULSE_LINKEDIN_ADS_ENABLED', credentials: ['AD_PULSE_LINKEDIN_CLIENT_ID', 'AD_PULSE_LINKEDIN_CLIENT_SECRET'] },
  { provider: 'youtube', setting: 'ADPULSE_YOUTUBE_ENABLED', credentials: ['AD_PULSE_YOUTUBE_CLIENT_ID', 'AD_PULSE_YOUTUBE_CLIENT_SECRET'] },
] as const;
type OptInProvider = (typeof optInProviders)[number]['provider'];

/** The hosted service holds data of other people, so there the switch counts only while old data is really deleted. */
const lacksRetention = (env: Env) => !isSelfHosted(env) && (!isRetentionEnforced(env) || env.ADPULSE_LIFECYCLE_ENABLED === 'false');

function isEnabled(name: OptInProvider, env: Env): boolean {
  return env[optInProviders.find(({ provider }) => provider === name)!.setting] === 'true' && !lacksRetention(env);
}

export const isLinkedInAdsEnabled = (env: Env = process.env): boolean => isEnabled('linkedin', env);
/** Google sign-in credentials, which this connector can reuse, do not turn it on. */
export const isYouTubeEnabled = (env: Env = process.env): boolean => isEnabled('youtube', env);

/** Switches that have no effect because the condition for them is missing. */
export function listOptInProblems(env: Env = process.env): string[] {
  if (!lacksRetention(env)) return [];
  return optInProviders.filter(({ setting }) => env[setting] === 'true')
    .map(({ setting }) => `${setting} needs ADPULSE_PROVIDER_RETENTION=enforce, and ADPULSE_LIFECYCLE_ENABLED must not be false`);
}

/** Providers that stay off although somebody set credentials for them. */
export function listProvidersOffWithCredentials(env: Env = process.env): OptInProvider[] {
  return optInProviders
    .filter(({ provider, credentials }) => !isEnabled(provider, env) && credentials.some((name) => env[name]?.trim()))
    .map(({ provider }) => provider);
}
