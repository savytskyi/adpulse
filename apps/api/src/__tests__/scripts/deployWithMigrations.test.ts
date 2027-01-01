/** The mode is fixed once for each process, so every case loads the modules again. */
function load(mode?: string) {
  jest.resetModules();
  const runReleaseMaintenance = jest.fn().mockResolvedValue(undefined);
  jest.doMock('../../scripts/releaseMaintenance', () => ({ runReleaseMaintenance }));
  jest.doMock('dotenv', () => ({ __esModule: true, default: { config: jest.fn() } }));
  if (mode === undefined) delete process.env.ADPULSE_DEPLOYMENT;
  else process.env.ADPULSE_DEPLOYMENT = mode;
  const { startCommunity, deployWithMigrations } = require('../../scripts/deployWithMigrations') as typeof import('../../scripts/deployWithMigrations');
  return { startCommunity, deployWithMigrations, runReleaseMaintenance };
}

const environment = { ...process.env };
afterEach(() => { process.env = { ...environment }; });

describe('the start command of this repository without an edition (CORE-10)', () => {
  it.each([[[]], [['--maintenance-only']]])('refuses hosted mode before it touches the database, with the arguments %j', async (args) => {
    const { startCommunity, runReleaseMaintenance } = load('hosted');
    await expect(startCommunity(args)).rejects.toThrow('ADPULSE_DEPLOYMENT=hosted needs the commercial extension');
    expect(runReleaseMaintenance).not.toHaveBeenCalled();
  });

  // With their real programs and databases: integration/startCommand.test.ts.
  it.each(['Hosted', 'HOSTED', 'production', 'self-hostd', 'cloud'])('refuses the mode %s before it touches the database, also for an edition', async (mode) => {
    const { startCommunity, deployWithMigrations, runReleaseMaintenance } = load(mode);
    for (const run of [() => startCommunity([]), () => startCommunity(['--maintenance-only']), () => deployWithMigrations(), () => deployWithMigrations({ maintenanceOnly: true })]) {
      await expect(run()).rejects.toThrow('ADPULSE_DEPLOYMENT must be self-hosted or hosted');
    }
    expect(runReleaseMaintenance).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '  ', 'self-hosted'])('migrates a self-hosted installation with the mode %j as before', async (mode) => {
    const { startCommunity, runReleaseMaintenance } = load(mode);
    await startCommunity(['--maintenance-only']);
    expect(runReleaseMaintenance).toHaveBeenCalledTimes(1);
  });
});
