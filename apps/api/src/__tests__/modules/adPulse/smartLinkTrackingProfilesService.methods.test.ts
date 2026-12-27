const mockTx = {
  trackingProfile: {
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
};

jest.mock('../../../lib/database', () => ({
  __esModule: true,
  default: {
    trackingProfile: {
      count: jest.fn(),
      delete: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    trackingProviderConfig: {
      create: jest.fn(),
      delete: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (callback: (tx: typeof mockTx) => Promise<unknown>) => callback(mockTx)),
  },
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveSubscription: jest.fn().mockResolvedValue(undefined),
  assertActiveWorkspaceSubscription: jest.fn().mockResolvedValue(undefined),
}));

import prisma from '../../../lib/database';
import { SmartLinkTrackingProfilesService } from '../../../modules/adPulse/smartLinks/smartLinkTrackingProfilesService';
import { assertActiveWorkspaceSubscription } from '../../../modules/adPulse/workspace/subscriptionAccess';

const mockedPrisma = prisma as jest.Mocked<typeof prisma>;
const mockedAssertActiveWorkspaceSubscription = assertActiveWorkspaceSubscription as jest.MockedFunction<typeof assertActiveWorkspaceSubscription>;
const testScope = { userId: 'user-1', workspaceId: 'workspace-1' };

const now = new Date('2026-04-27T10:00:00.000Z');

function buildProvider(overrides: Record<string, unknown> = {}) {
  return {
    id: 'provider-1',
    projectId: 'user-1',
    workspaceId: 'workspace-1',
    trackingProfileId: 'profile-1',
    provider: 'META_PIXEL',
    name: 'Meta Pixel',
    enabled: true,
    config: { pixelId: '123' },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as any;
}

function buildProfile(overrides: Record<string, unknown> = {}, providers: unknown[] = []) {
  return {
    id: 'profile-1',
    projectId: 'user-1',
    workspaceId: 'workspace-1',
    name: 'Main profile',
    description: null,
    isDefault: true,
    providers,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as any;
}

describe('SmartLinkTrackingProfilesService profile and provider methods', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAssertActiveWorkspaceSubscription.mockResolvedValue(undefined);
    mockedPrisma.$transaction.mockImplementation(async (callback: any) => callback(mockTx));
    mockTx.trackingProfile.create.mockResolvedValue(buildProfile({
      name: 'Main profile',
      description: 'Launch tracking',
      isDefault: true,
    }));
    mockTx.trackingProfile.update.mockResolvedValue(buildProfile());
    mockTx.trackingProfile.updateMany.mockResolvedValue({ count: 1 });
    mockedPrisma.trackingProfile.count.mockResolvedValue(0);
    mockedPrisma.trackingProfile.findFirst.mockResolvedValue(buildProfile());
    mockedPrisma.trackingProfile.findMany.mockResolvedValue([] as any);
    mockedPrisma.trackingProviderConfig.create.mockResolvedValue(buildProvider());
    mockedPrisma.trackingProviderConfig.update.mockResolvedValue(buildProvider());
    mockedPrisma.trackingProviderConfig.delete.mockResolvedValue(buildProvider());
    mockedPrisma.trackingProviderConfig.findFirst.mockResolvedValue(buildProvider({
      config: { pixelId: '123', accessToken: 'server-secret' },
    }));
  });

  it('creates the first profile as default and clears older defaults atomically', async () => {
    const service = new SmartLinkTrackingProfilesService();

    const result = await service.createProfile(testScope, {
      name: ' Main profile ',
      description: ' Launch tracking ',
    });

    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedPrisma.trackingProfile.count).toHaveBeenCalledWith({ where: { projectId: 'user-1', workspaceId: 'workspace-1' } });
    expect(mockedPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(mockTx.trackingProfile.updateMany).toHaveBeenCalledWith({
      where: { projectId: 'user-1', workspaceId: 'workspace-1', isDefault: true },
      data: { isDefault: false },
    });
    expect(mockTx.trackingProfile.create).toHaveBeenCalledWith({
      data: {
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        name: 'Main profile',
        description: 'Launch tracking',
        isDefault: true,
      },
      include: { providers: true },
    });
    expect(result).toEqual(expect.objectContaining({
      id: 'profile-1',
      projectId: 'user-1',
      name: 'Main profile',
      description: 'Launch tracking',
      isDefault: true,
      providers: [],
      createdAt: '2026-04-27T10:00:00.000Z',
    }));
  });

  it('rejects blank profile names before counting or creating profiles', async () => {
    const service = new SmartLinkTrackingProfilesService();

    await expect(service.createProfile(testScope, { name: '   ' })).rejects.toThrow('Tracking profile name is required');
    expect(mockedPrisma.trackingProfile.count).not.toHaveBeenCalled();
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not return profiles that are missing or owned by another workspace', async () => {
    mockedPrisma.trackingProfile.findFirst.mockResolvedValueOnce(null as any);

    const service = new SmartLinkTrackingProfilesService();

    await expect(service.getProfile(testScope, 'profile-1')).rejects.toThrow('Tracking profile not found');
  });

  it('lists profiles with providers sorted by creation time and server-only config redacted', async () => {
    mockedPrisma.trackingProfile.findMany.mockResolvedValue([
      buildProfile({}, [
        buildProvider({
          id: 'provider-newer',
          name: 'Newer provider',
          config: { pixelId: 'newer', accessToken: 'newer-secret' },
          createdAt: new Date('2026-04-27T11:00:00.000Z'),
        }),
        buildProvider({
          id: 'provider-older',
          name: 'Older provider',
          config: { pixelId: 'older', accessToken: 'older-secret' },
          createdAt: new Date('2026-04-27T09:00:00.000Z'),
        }),
      ]),
    ] as any);

    const service = new SmartLinkTrackingProfilesService();
    const result = await service.listProfiles(testScope);

    expect(mockedAssertActiveWorkspaceSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'user-1' });
    expect(mockedPrisma.trackingProfile.findMany).toHaveBeenCalledWith({
      where: { projectId: 'user-1', workspaceId: 'workspace-1' },
      include: { providers: true },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
    expect(result[0].providers.map((provider) => provider.id)).toEqual(['provider-older', 'provider-newer']);
    expect(result[0].providers[0].config).toEqual({ pixelId: 'older' });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('updates profile details and clears competing defaults when promoted to default', async () => {
    mockedPrisma.trackingProfile.findFirst.mockResolvedValueOnce(buildProfile({
      description: 'Keep this description',
      isDefault: false,
    }));
    mockTx.trackingProfile.update.mockResolvedValue(buildProfile({
      name: 'Renamed profile',
      description: 'Keep this description',
      isDefault: true,
    }));

    const service = new SmartLinkTrackingProfilesService();
    const result = await service.updateProfile(testScope, 'profile-1', {
      name: ' Renamed profile ',
      isDefault: true,
    });

    expect(mockTx.trackingProfile.updateMany).toHaveBeenCalledWith({
      where: { projectId: 'user-1', workspaceId: 'workspace-1', isDefault: true, id: { not: 'profile-1' } },
      data: { isDefault: false },
    });
    expect(mockTx.trackingProfile.update).toHaveBeenCalledWith({
      where: { id: 'profile-1' },
      data: {
        name: 'Renamed profile',
        description: 'Keep this description',
        isDefault: true,
      },
      include: { providers: true },
    });
    expect(result).toEqual(expect.objectContaining({
      name: 'Renamed profile',
      description: 'Keep this description',
      isDefault: true,
    }));
  });

  it('rejects blank profile names without mutating the profile', async () => {
    const service = new SmartLinkTrackingProfilesService();

    await expect(service.updateProfile(testScope, 'profile-1', { name: '   ' })).rejects.toThrow('Tracking profile name is required');
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockTx.trackingProfile.update).not.toHaveBeenCalled();
  });

  it('deletes profiles only after ownership is verified', async () => {
    const service = new SmartLinkTrackingProfilesService();

    await expect(service.deleteProfile(testScope, 'profile-1')).resolves.toEqual({ success: true });
    expect(mockedPrisma.trackingProfile.findFirst).toHaveBeenCalledWith({
      where: { id: 'profile-1', projectId: 'user-1', workspaceId: 'workspace-1' },
      include: { providers: true },
    });
    expect(mockedPrisma.trackingProfile.delete).toHaveBeenCalledWith({ where: { id: 'profile-1' } });
  });

  it('creates provider configs with sanitized defaults before returning the owning profile', async () => {
    mockedPrisma.trackingProfile.findFirst
      .mockResolvedValueOnce(buildProfile())
      .mockResolvedValueOnce(buildProfile({}, [
        buildProvider({
          provider: 'GOOGLE_ADS',
          name: 'Google Ads',
          config: {
            adsConversionId: 'AW-123',
            defaultConversionLabel: 'Signup',
            clientSecret: 'server-secret',
          },
        }),
      ]));

    const service = new SmartLinkTrackingProfilesService();
    const result = await service.createProvider(testScope, 'profile-1', {
      provider: 'GOOGLE_ADS',
      name: '   ',
      config: {
        adsConversionId: ' AW-123 ',
        defaultConversionLabel: ' Signup ',
      },
    });

    expect(mockedPrisma.trackingProviderConfig.create).toHaveBeenCalledWith({
      data: {
        projectId: 'user-1',
        workspaceId: 'workspace-1',
        trackingProfileId: 'profile-1',
        provider: 'GOOGLE_ADS',
        name: 'Google Ads',
        enabled: true,
        config: {
          adsConversionId: 'AW-123',
          defaultConversionLabel: 'Signup',
        },
      },
    });
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'GOOGLE_ADS',
        name: 'Google Ads',
        config: {
          adsConversionId: 'AW-123',
          defaultConversionLabel: 'Signup',
        },
      }),
    ]);
    expect(JSON.stringify(result)).not.toContain('server-secret');
  });

  it('rejects unsupported tracking providers before creating config records', async () => {
    const service = new SmartLinkTrackingProfilesService();

    await expect(service.createProvider(testScope, 'profile-1', {
      provider: 'UNSUPPORTED_PIXEL' as any,
      config: {},
    })).rejects.toThrow('Tracking provider is not supported');
    expect(mockedPrisma.trackingProviderConfig.create).not.toHaveBeenCalled();
  });

  it('updates provider configs by preserving existing server-side fields and redacting them from the response', async () => {
    mockedPrisma.trackingProviderConfig.findFirst.mockResolvedValue(buildProvider({
      provider: 'META_PIXEL',
      config: { pixelId: '123', accessToken: 'server-secret' },
    }));
    mockedPrisma.trackingProfile.findFirst.mockResolvedValue(buildProfile({}, [
      buildProvider({
        provider: 'META_PIXEL',
        name: 'Meta Pixel',
        enabled: false,
        config: {
          pixelId: '123',
          accessToken: 'server-secret',
          testEventCode: 'TEST123',
        },
      }),
    ]));

    const service = new SmartLinkTrackingProfilesService();
    const result = await service.updateProvider(testScope, 'provider-1', {
      name: '   ',
      enabled: false,
      config: { testEventCode: 'TEST123' },
    });

    expect(mockedPrisma.trackingProviderConfig.update).toHaveBeenCalledWith({
      where: { id: 'provider-1' },
      data: {
        provider: 'META_PIXEL',
        name: 'Meta Pixel',
        enabled: false,
        config: {
          pixelId: '123',
          accessToken: 'server-secret',
          testEventCode: 'TEST123',
        },
      },
    });
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'META_PIXEL',
        enabled: false,
        config: { pixelId: '123', testEventCode: 'TEST123' },
      }),
    ]);
    expect(JSON.stringify(result)).not.toContain('server-secret');
  });

  it('does not delete a provider config unless it belongs to the workspace', async () => {
    mockedPrisma.trackingProviderConfig.findFirst.mockResolvedValue(null as any);

    const service = new SmartLinkTrackingProfilesService();

    await expect(service.deleteProvider(testScope, 'provider-1')).rejects.toThrow('Tracking provider config not found');
    expect(mockedPrisma.trackingProviderConfig.delete).not.toHaveBeenCalled();
    expect(mockedPrisma.trackingProfile.findFirst).not.toHaveBeenCalled();
  });

  it('does not update a provider config unless it belongs to the workspace', async () => {
    mockedPrisma.trackingProviderConfig.findFirst.mockResolvedValue(null as any);

    const service = new SmartLinkTrackingProfilesService();

    await expect(service.updateProvider(testScope, 'provider-1', { enabled: false })).rejects.toThrow('Tracking provider config not found');
    expect(mockedPrisma.trackingProviderConfig.update).not.toHaveBeenCalled();
    expect(mockedPrisma.trackingProfile.findFirst).not.toHaveBeenCalled();
  });

  it('deletes owned provider configs and returns the updated profile', async () => {
    mockedPrisma.trackingProviderConfig.findFirst.mockResolvedValue(buildProvider({
      id: 'provider-1',
      trackingProfileId: 'profile-1',
    }));
    mockedPrisma.trackingProfile.findFirst.mockResolvedValue(buildProfile({}, []));

    const service = new SmartLinkTrackingProfilesService();
    const result = await service.deleteProvider(testScope, 'provider-1');

    expect(mockedPrisma.trackingProviderConfig.delete).toHaveBeenCalledWith({ where: { id: 'provider-1' } });
    expect(result.providers).toEqual([]);
  });
});
