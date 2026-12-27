import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_ONLY_INTEGRATIONS_MESSAGE, useIntegrationActionRunner } from './useIntegrationActionRunner';

const { captureFrontendExceptionMock } = vi.hoisted(() => ({ captureFrontendExceptionMock: vi.fn() }));

vi.mock('../lib/telemetry', () => ({ captureFrontendException: captureFrontendExceptionMock }));

function renderRunner(props: { workspaceId?: string; readOnly?: boolean } = {}) {
  const setters = { setConnectionSummary: vi.fn(), setError: vi.fn(), setAccessPromptPlatform: vi.fn() };
  const loadIntegrations = vi.fn().mockResolvedValue([]);
  const hook = renderHook(
    ({ workspaceId, readOnly }: { workspaceId?: string; readOnly?: boolean }) => useIntegrationActionRunner({ token: 'token-1', workspaceId, readOnly, loadIntegrations, ...setters }),
    { initialProps: { workspaceId: 'workspace-1', ...props } },
  );
  return { ...hook, ...setters, loadIntegrations };
}

const action = { area: 'test_action', accessPlatform: 'telegram', fallbackMessage: 'It failed', throwToForm: true };

describe('useIntegrationActionRunner', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends nothing for a guest', async () => {
    const { result, setError } = renderRunner({ readOnly: true });
    const request = vi.fn();

    await expect(result.current.run({ ...action, request, onSuccess: vi.fn() })).resolves.toBe(false);

    expect(request).not.toHaveBeenCalled();
    expect(setError).toHaveBeenCalledWith(READ_ONLY_INTEGRATIONS_MESSAGE);
  });

  it('does not reload or report a result after the workspace was switched', async () => {
    const { loadIntegrations, rerender, result } = renderRunner();
    let finish = () => undefined as void;
    const progress = { start: vi.fn(), stop: vi.fn() };
    const onSuccess = vi.fn();
    let run: Promise<boolean>;
    act(() => {
      run = result.current.run({ ...action, progress, request: () => new Promise<void>((resolve) => { finish = resolve; }), onSuccess });
    });

    rerender({ workspaceId: 'workspace-2' });
    finish();

    await expect(run!).resolves.toBe(false);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(progress.stop).not.toHaveBeenCalled();
    await result.current.reload('workspace-1');
    expect(loadIntegrations).not.toHaveBeenCalled();
  });

  it('throws a failure to the form that asked for it, but opens the access prompt for a refusal', async () => {
    const { result, setAccessPromptPlatform, setError } = renderRunner();
    const onSuccess = vi.fn();

    await expect(result.current.run({ ...action, request: () => Promise.reject(new Error('Channel not found')), onSuccess })).rejects.toThrow('Channel not found');
    await expect(result.current.run({ ...action, request: () => Promise.reject('offline'), onSuccess })).rejects.toThrow('It failed');
    expect(setAccessPromptPlatform).not.toHaveBeenCalled();

    const refusal = Object.assign(new Error('No access'), { code: 'ENTITLEMENT_REQUIRED' });
    await expect(result.current.run({ ...action, request: () => Promise.reject(refusal), onSuccess })).resolves.toBe(false);

    expect(setAccessPromptPlatform).toHaveBeenCalledWith('telegram');
    expect(setError).not.toHaveBeenCalledWith(expect.any(String));
    expect(captureFrontendExceptionMock).toHaveBeenCalledTimes(3);
  });
});
