/** The mode is fixed once for each process, so every case loads the modules again. */
function load(mode?: string) {
  jest.resetModules();
  const runReleaseMaintenance = jest.fn().mockResolvedValue(undefined);
  jest.doMock('../../scripts/releaseMaintenance', () => ({ runReleaseMaintenance }));
  jest.doMock('dotenv', () => ({ __esModule: true, default: { config: jest.fn() } }));
  if (mode === undefined) delete process.env.ADPULSE_DEPLOYMENT;
  else process.env.ADPULSE_DEPLOYMENT = mode;
  const { startCommunity } = require('../../scripts/deployWithMigrations') as typeof import('../../scripts/deployWithMigrations');
  return { startCommunity, runReleaseMaintenance };
}

const environment = { ...process.env };
afterEach(() => { process.env = { ...environment }; });

describe('the start command of this repository without an edition (CORE-10)', () => {
  it.each([[[]], [['--maintenance-only']]])('refuses hosted mode before it touches the database, with the arguments %j', async (args) => {
    const { startCommunity, runReleaseMaintenance } = load('hosted');
    await expect(startCommunity(args)).rejects.toThrow('ADPULSE_DEPLOYMENT=hosted needs the commercial extension');
    expect(runReleaseMaintenance).not.toHaveBeenCalled();
  });

  it.each([undefined, 'self-hosted'])('migrates a self-hosted installation with the mode %s as before', async (mode) => {
    const { startCommunity, runReleaseMaintenance } = load(mode);
    await startCommunity(['--maintenance-only']);
    expect(runReleaseMaintenance).toHaveBeenCalledTimes(1);
  });
});
