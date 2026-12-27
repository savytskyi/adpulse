import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider, useWorkspace } from './WorkspaceContext';
import type { WorkspaceSummary } from '../lib/types';

const authState = vi.hoisted(() => ({
  token: 'token-1' as string | null,
  user: { id: 'user-1' },
}));

const workspaceStorageKey = 'ad-pulse-workspace-id:user-1';

const apiMocks = vi.hoisted(() => ({
  registerApiWorkspaceIdProvider: vi.fn(),
  workspaceApi: {
    create: vi.fn(),
    list: vi.fn(),
  },
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('../lib/api', () => ({
  registerApiWorkspaceIdProvider: apiMocks.registerApiWorkspaceIdProvider,
  workspaceApi: apiMocks.workspaceApi,
}));

const ownerWorkspace: WorkspaceSummary = {
  id: 'workspace-owner',
  name: 'Owner Workspace',
  ownerUserId: 'owner-1',
  ownerName: 'Owner',
  ownerEmail: 'owner@example.com',
  role: 'OWNER',
  canWrite: true,
  memberCount: 1,
  createdAt: '2026-05-21T00:00:00.000Z',
};

const guestWorkspace: WorkspaceSummary = {
  id: 'workspace-guest',
  name: 'Guest Workspace',
  ownerUserId: 'owner-2',
  ownerName: 'Client',
  ownerEmail: 'client@example.com',
  role: 'GUEST',
  canWrite: false,
  memberCount: 2,
  createdAt: '2026-05-21T00:00:00.000Z',
};

let latestWorkspace: ReturnType<typeof useWorkspace> | null = null;

function Probe() {
  latestWorkspace = useWorkspace();

  return (
    <div>
      <div data-testid="selected-id">{latestWorkspace.selectedWorkspaceId || 'none'}</div>
      <div data-testid="can-write">{latestWorkspace.canWrite ? 'yes' : 'no'}</div>
      <div data-testid="workspace-count">{latestWorkspace.workspaces.length}</div>
      <div data-testid="workspace-error">{latestWorkspace.error || 'none'}</div>
    </div>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

describe('WorkspaceProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    latestWorkspace = null;
    authState.token = 'token-1';
    authState.user = { id: 'user-1' };
    apiMocks.registerApiWorkspaceIdProvider.mockReset();
    apiMocks.workspaceApi.create.mockReset();
    apiMocks.workspaceApi.list.mockReset();
  });

  it('restores only stored workspace ids that are still available', async () => {
    window.localStorage.setItem(workspaceStorageKey, guestWorkspace.id);
    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace, guestWorkspace]);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(guestWorkspace.id);
    });

    const provider = apiMocks.registerApiWorkspaceIdProvider.mock.calls.find((call) => typeof call[0] === 'function')?.[0];
    expect(provider?.()).toBe(guestWorkspace.id);
    expect(screen.getByTestId('can-write')).toHaveTextContent('no');
    expect(screen.getByTestId('workspace-count')).toHaveTextContent('2');
  });

  it('falls back to the first available workspace when stored selection is stale', async () => {
    window.localStorage.setItem(workspaceStorageKey, 'missing-workspace');
    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace, guestWorkspace]);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    expect(window.localStorage.getItem(workspaceStorageKey)).toBe(ownerWorkspace.id);
  });

  it('falls back from the legacy global workspace key once', async () => {
    window.localStorage.setItem('ad-pulse-workspace-id', guestWorkspace.id);
    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace, guestWorkspace]);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(guestWorkspace.id);
    });

    expect(window.localStorage.getItem(workspaceStorageKey)).toBe(guestWorkspace.id);
    expect(window.localStorage.getItem('ad-pulse-workspace-id')).toBeNull();
  });

  it('clears stored workspace selection when the user is signed out', async () => {
    window.localStorage.setItem(workspaceStorageKey, ownerWorkspace.id);
    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace]);

    const view = render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    authState.token = null;
    authState.user = null as any;
    view.rerender(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent('none');
    });

    expect(screen.getByTestId('workspace-count')).toHaveTextContent('0');
    expect(window.localStorage.getItem(workspaceStorageKey)).toBeNull();
    expect(window.localStorage.getItem('ad-pulse-workspace-id')).toBeNull();
  });

  it('ignores stale workspace responses after sign out', async () => {
    let resolveWorkspaceList: ((workspaces: WorkspaceSummary[]) => void) | null = null;
    apiMocks.workspaceApi.list.mockReturnValueOnce(new Promise<WorkspaceSummary[]>((resolve) => {
      resolveWorkspaceList = resolve;
    }));

    const view = render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(apiMocks.workspaceApi.list).toHaveBeenCalledTimes(1);
    });

    authState.token = null;
    authState.user = null as any;
    view.rerender(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await act(async () => {
      resolveWorkspaceList?.([ownerWorkspace]);
    });

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent('none');
    });
    expect(screen.getByTestId('workspace-count')).toHaveTextContent('0');
    expect(window.localStorage.getItem(workspaceStorageKey)).toBeNull();
    expect(window.localStorage.getItem('ad-pulse-workspace-id')).toBeNull();
  });

  it('creates a workspace, refreshes the list, and selects it', async () => {
    const newWorkspace: WorkspaceSummary = {
      ...ownerWorkspace,
      id: 'workspace-new',
      name: 'New Brand',
      memberCount: 1,
    };
    apiMocks.workspaceApi.list
      .mockResolvedValueOnce([ownerWorkspace])
      .mockResolvedValueOnce([ownerWorkspace, newWorkspace]);
    apiMocks.workspaceApi.create.mockResolvedValueOnce(newWorkspace);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    await act(async () => {
      await latestWorkspace?.createWorkspace('New Brand');
    });

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(newWorkspace.id);
    });

    expect(apiMocks.workspaceApi.create).toHaveBeenCalledWith('token-1', 'New Brand', expect.any(String));
    expect(apiMocks.workspaceApi.list).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(workspaceStorageKey)).toBe(newWorkspace.id);
  });

  it('keeps a committed workspace when the inventory fails and retries only the read', async () => {
    const created = { ...ownerWorkspace, id: 'committed', name: 'Committed Brand' };
    apiMocks.workspaceApi.list
      .mockResolvedValueOnce([ownerWorkspace])
      .mockRejectedValueOnce(new Error('Inventory unavailable'))
      .mockResolvedValueOnce([ownerWorkspace, created]);
    apiMocks.workspaceApi.create.mockResolvedValueOnce(created);
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id));

    await act(async () => { await latestWorkspace?.createWorkspace('Committed Brand'); });
    expect(screen.getByTestId('selected-id')).toHaveTextContent(created.id);
    expect(latestWorkspace?.error).toBe('Inventory unavailable');
    await act(async () => { await latestWorkspace?.refreshWorkspaces(); });
    expect(latestWorkspace?.error).toBeNull();
    expect(screen.getByTestId('selected-id')).toHaveTextContent(created.id);
    expect(apiMocks.workspaceApi.create).toHaveBeenCalledTimes(1);
  });

  it('reuses the create key after an ambiguous failure and clears it after success', async () => {
    const created = { ...ownerWorkspace, id: 'created-once', name: 'Same Name' };
    apiMocks.workspaceApi.list.mockResolvedValue([ownerWorkspace, created]);
    apiMocks.workspaceApi.create.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue(created);
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await waitFor(() => expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id));

    await act(async () => {
      await expect(latestWorkspace?.createWorkspace('Same Name')).rejects.toThrow('Response lost');
      await latestWorkspace?.createWorkspace('Same Name');
    });
    const retryKey = apiMocks.workspaceApi.create.mock.calls[0][2];
    expect(apiMocks.workspaceApi.create.mock.calls[1][2]).toBe(retryKey);
    await act(async () => { await latestWorkspace?.createWorkspace('Same Name'); });
    expect(apiMocks.workspaceApi.create.mock.calls[2][2]).not.toBe(retryKey);
  });

  it('rejects explicit refresh calls when inventory refresh fails while keeping the selection', async () => {
    apiMocks.workspaceApi.list
      .mockResolvedValueOnce([ownerWorkspace])
      .mockRejectedValueOnce(new Error('Workspace list failed'));

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    let refreshError: unknown;
    await act(async () => {
      try {
        await latestWorkspace?.refreshWorkspaces();
      } catch (error) {
        refreshError = error;
      }
    });

    expect(refreshError).toEqual(new Error('Workspace list failed'));
    expect(screen.getByTestId('workspace-error')).toHaveTextContent('Workspace list failed');
    expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
  });

  it('persists direct workspace switches per signed-in user', async () => {
    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace, guestWorkspace]);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    act(() => {
      latestWorkspace?.selectWorkspace(guestWorkspace.id);
    });

    expect(screen.getByTestId('selected-id')).toHaveTextContent(guestWorkspace.id);
    expect(window.localStorage.getItem(workspaceStorageKey)).toBe(guestWorkspace.id);
  });

  it('preserves a pending workspace switch while the workspace list is loading', async () => {
    const workspaceList = deferred<WorkspaceSummary[]>();
    apiMocks.workspaceApi.list.mockReturnValueOnce(workspaceList.promise);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(apiMocks.workspaceApi.list).toHaveBeenCalledTimes(1);
    });

    act(() => {
      latestWorkspace?.selectWorkspace(guestWorkspace.id);
    });

    expect(screen.getByTestId('selected-id')).toHaveTextContent(guestWorkspace.id);
    expect(window.localStorage.getItem(workspaceStorageKey)).toBe(guestWorkspace.id);

    await act(async () => {
      workspaceList.resolve([ownerWorkspace, guestWorkspace]);
      await workspaceList.promise;
    });

    expect(screen.getByTestId('selected-id')).toHaveTextContent(guestWorkspace.id);
  });

  it('continues with in-memory state when localStorage throws', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });

    apiMocks.workspaceApi.list.mockResolvedValueOnce([ownerWorkspace]);

    render(
      <WorkspaceProvider>
        <Probe />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(ownerWorkspace.id);
    });

    expect(getItemSpy).toHaveBeenCalled();
    expect(setItemSpy).toHaveBeenCalled();

    getItemSpy.mockRestore();
    setItemSpy.mockRestore();
  });
});
