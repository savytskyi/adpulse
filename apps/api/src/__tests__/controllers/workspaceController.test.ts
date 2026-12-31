const mockSyncWorkspaceDomainRating = jest.fn();
const mockUpdateSettings = jest.fn();

jest.mock('../../modules/adPulse/domainRating/domainRatingService', () => ({
  DomainRatingService: jest.fn().mockImplementation(() => ({
    syncWorkspaceDomainRating: mockSyncWorkspaceDomainRating,
  })),
  normalizeDomainRatingTarget: jest.fn((input: string | null | undefined) => {
    const trimmed = input?.trim();
    return trimmed ? trimmed.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '') : null;
  }),
}));

jest.mock('../../services/workspaceService', () => ({
  workspaceService: {
    updateSettings: mockUpdateSettings,
  },
}));

import { ForbiddenError } from '../../middleware/errorHandler';
import { updateWorkspaceSettings } from '../../controllers/workspaceController';

describe('workspaceController.updateWorkspaceSettings', () => {
  const workspace = {
    id: 'workspace-1',
    name: 'Workspace',
    ownerUserId: 'user-1',
    role: 'OWNER',
    canWrite: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const saved = { id: 'workspace-1', name: 'New name', domainRatingTarget: 'example.com', updatedAt: '2026-06-11T12:00:00.000Z' };

  it('saves the settings before it asks Ahrefs for the domain rating', async () => {
    mockUpdateSettings.mockResolvedValue(saved);
    mockSyncWorkspaceDomainRating.mockResolvedValue({ id: 'rating-1' });
    const res = { json: jest.fn() };

    await updateWorkspaceSettings({ workspace, body: { name: 'New name', domainRatingTarget: ' https://www.Example.com/path ' } } as any, res as any);

    expect(mockUpdateSettings).toHaveBeenCalledWith(workspace, { name: 'New name', domainRatingTarget: 'example.com' });
    expect(mockSyncWorkspaceDomainRating).toHaveBeenCalledWith('workspace-1', { target: 'example.com' });
    expect(mockUpdateSettings.mock.invocationCallOrder[0]).toBeLessThan(mockSyncWorkspaceDomainRating.mock.invocationCallOrder[0]);
    expect(res.json).toHaveBeenCalledWith(saved);
  });

  it('keeps the saved settings and says so when Ahrefs does not answer', async () => {
    mockUpdateSettings.mockResolvedValue(saved);
    mockSyncWorkspaceDomainRating.mockRejectedValue(new Error('Ahrefs unavailable'));
    const res = { json: jest.fn() };

    await updateWorkspaceSettings({ workspace, body: { name: 'New name', domainRatingTarget: 'example.com' } } as any, res as any);

    expect(res.json).toHaveBeenCalledWith({ ...saved, domainRatingUnavailable: true });
  });

  it('clears a domain without calling Ahrefs', async () => {
    mockUpdateSettings.mockResolvedValue({ id: 'workspace-1', domainRatingTarget: null, updatedAt: '2026-06-11T12:00:00.000Z' });
    const res = { json: jest.fn() };

    await updateWorkspaceSettings({ workspace, body: { domainRatingTarget: null } } as any, res as any);

    expect(mockSyncWorkspaceDomainRating).not.toHaveBeenCalled();
    expect(mockUpdateSettings).toHaveBeenCalledWith(workspace, { domainRatingTarget: null });
    expect(res.json).toHaveBeenCalledWith({ id: 'workspace-1', domainRatingTarget: null, updatedAt: '2026-06-11T12:00:00.000Z' });
  });

  it('updates a workspace name without calling Ahrefs', async () => {
    mockUpdateSettings.mockResolvedValue({ id: 'workspace-1', name: 'New Workspace', domainRatingTarget: null, updatedAt: '2026-06-11T12:00:00.000Z' });
    const res = { json: jest.fn() };

    await updateWorkspaceSettings({ workspace, body: { name: 'New Workspace' } } as any, res as any);

    expect(mockSyncWorkspaceDomainRating).not.toHaveBeenCalled();
    expect(mockUpdateSettings).toHaveBeenCalledWith(workspace, { name: 'New Workspace' });
    expect(res.json).toHaveBeenCalledWith({ id: 'workspace-1', name: 'New Workspace', domainRatingTarget: null, updatedAt: '2026-06-11T12:00:00.000Z' });
  });

  it('rejects read-only workspace settings updates before syncing Ahrefs', async () => {
    await expect(updateWorkspaceSettings({ workspace: { ...workspace, role: 'GUEST', canWrite: false }, body: { domainRatingTarget: 'example.com' } } as any, { json: jest.fn() } as any))
      .rejects.toBeInstanceOf(ForbiddenError);

    expect(mockSyncWorkspaceDomainRating).not.toHaveBeenCalled();
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });
});
