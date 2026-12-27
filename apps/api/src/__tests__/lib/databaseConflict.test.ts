import { retryDatabaseConflicts } from '../../lib/databaseConflict';
import { classifyOperationalError } from '../../lib/operationalError';

const cause = { kind: 'TransactionWriteConflict', originalCode: '40001' };
const atQuery = Object.assign(new Error('write conflict'), { name: 'PrismaClientKnownRequestError', code: 'P2034' });
const atRawQuery = Object.assign(new Error('raw'), { name: 'PrismaClientKnownRequestError', code: 'P2010', meta: { driverAdapterError: { cause } } });
const atCommit = Object.assign(new Error('TransactionWriteConflict'), { name: 'DriverAdapterError', cause });
const duplicateKey = Object.assign(new Error('duplicate'), { name: 'PrismaClientKnownRequestError', code: 'P2002' });

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test.each([['query', atQuery], ['raw query', atRawQuery], ['commit', atCommit], ['duplicate key', duplicateKey]])('repeats a conflict reported by a %s', async (_name, error) => {
  expect(classifyOperationalError(error)).toBe('database_conflict');
  const write = jest.fn().mockRejectedValueOnce(error).mockResolvedValue('stored');
  const result = retryDatabaseConflicts(write);
  await jest.runAllTimersAsync();
  await expect(result).resolves.toBe('stored');
  expect(write).toHaveBeenCalledTimes(2);
});

test.each([
  ['a lost connection', Object.assign(new Error('closed'), { code: 'P1017' })],
  ['another raw query error', Object.assign(new Error('raw'), { code: 'P2010', meta: { driverAdapterError: { cause: { kind: 'postgres' } } } })],
  ['another commit error', Object.assign(new Error('check'), { name: 'DriverAdapterError', cause: { kind: 'postgres' } })],
  ['a provider answer', Object.assign(new Error('conflict'), { response: { status: 409 } })],
  ['nothing', undefined],
])('does not repeat %s', async (_name, error) => {
  const write = jest.fn().mockRejectedValue(error);
  await expect(retryDatabaseConflicts(write)).rejects.toBe(error);
  expect(write).toHaveBeenCalledTimes(1);
});

test('gives up after twelve attempts and less than 13 seconds', async () => {
  const write = jest.fn().mockRejectedValue(atCommit);
  const startedAt = Date.now();
  const result = retryDatabaseConflicts(write).catch((error: unknown) => error);
  await jest.runAllTimersAsync();
  expect(await result).toBe(atCommit);
  expect(write).toHaveBeenCalledTimes(12);
  expect(Date.now() - startedAt).toBeLessThan(13_000);
});

test('stops waiting when the lease is lost', async () => {
  const controller = new AbortController();
  const write = jest.fn().mockRejectedValue(atQuery);
  const result = retryDatabaseConflicts(write, controller.signal).catch((error: unknown) => error);
  await jest.advanceTimersByTimeAsync(1);
  const lost = new Error('lease lost');
  controller.abort(lost);
  expect(await result).toBe(lost);
  expect(write).toHaveBeenCalledTimes(1);
});
