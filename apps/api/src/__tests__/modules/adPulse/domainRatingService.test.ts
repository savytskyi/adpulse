jest.mock('../../../lib/database', () => ({
  ahrefsDomainRating: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
  workspace: {
    findUnique: jest.fn(),
  },
}));

jest.mock('../../../lib/logger', () => ({
  logger: {
    warn: jest.fn(),
  },
}));

import axios from 'axios';
import prisma from '../../../lib/database';
import { DomainRatingService, normalizeDomainRatingTarget } from '../../../modules/adPulse/domainRating/domainRatingService';

jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedPrisma = prisma as jest.Mocked<typeof prisma>;

describe('DomainRatingService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.get.mockReset();
    mockedPrisma.workspace.findUnique.mockReset();
    mockedPrisma.ahrefsDomainRating.findFirst.mockReset();
    mockedPrisma.ahrefsDomainRating.findMany.mockReset();
    mockedPrisma.ahrefsDomainRating.findUnique.mockReset();
    mockedPrisma.ahrefsDomainRating.upsert.mockReset();
  });

  it('normalizes domain rating targets to a hostname', () => {
    expect(normalizeDomainRatingTarget(' https://www.Example.com/pricing?utm=1 ')).toBe('example.com');
    expect(normalizeDomainRatingTarget('blog.example.com')).toBe('blog.example.com');
    expect(normalizeDomainRatingTarget('')).toBeNull();
    for (const input of ['not a domain', '169.254.169.254', 'http://127.0.0.1:8080/', 'http://2130706433', '[::1]']) {
      expect(() => normalizeDomainRatingTarget(input)).toThrow('Enter a valid domain like example.com');
    }
  });

  it('fetches Ahrefs rating and stores one row per workspace, target, and date', async () => {
    const service = new DomainRatingService();
    const savedRow = {
      id: 'rating-1',
      workspaceId: 'workspace-1',
      target: 'example.com',
      date: new Date('2026-06-10T00:00:00.000Z'),
      domainRating: 42.4,
      fetchedAt: new Date('2026-06-10T08:00:00.000Z'),
    };

    mockedPrisma.workspace.findUnique.mockResolvedValue({ domainRatingTarget: 'example.com' } as any);
    mockedPrisma.ahrefsDomainRating.findUnique.mockResolvedValue(null);
    mockedPrisma.ahrefsDomainRating.upsert.mockResolvedValue(savedRow as any);
    mockedAxios.get.mockResolvedValue({ data: { domain_rating: { domain_rating: 42.4 } } } as any);

    await expect(service.syncWorkspaceDomainRating('workspace-1', { date: '2026-06-10' })).resolves.toBe(savedRow);

    expect(mockedAxios.get).toHaveBeenCalledWith('https://api.ahrefs.com/v3/public/domain-rating-free', expect.objectContaining({
      params: { target: 'example.com' },
    }));
    expect(mockedPrisma.ahrefsDomainRating.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        workspaceId_target_date: {
          workspaceId: 'workspace-1',
          target: 'example.com',
          date: new Date('2026-06-10T00:00:00.000Z'),
        },
      },
      create: expect.objectContaining({
        domainRating: 42.4,
        target: 'example.com',
        workspaceId: 'workspace-1',
      }),
    }));
  });

  it.each([null, '', { domain_rating: { domain_rating: ' ' } }, { domain_rating: { domain_rating: false } }])(
    'rejects malformed or empty Ahrefs data (%j)',
    async (data) => {
      mockedAxios.get.mockResolvedValue({ data });
      await expect(new DomainRatingService().fetchDomainRating('example.com'))
        .rejects.toThrow('Ahrefs did not return a domain rating');
    },
  );

  it('preserves a numeric string in the raw payload and returns its rating as a number', async () => {
    const payload = { domain_rating: { domain_rating: '0' } };
    mockedAxios.get.mockResolvedValue({ data: payload });
    await expect(new DomainRatingService().fetchDomainRating('example.com')).resolves.toEqual({ payload, rating: 0 });
  });

  it('does not call Ahrefs again when today already has a saved row', async () => {
    const service = new DomainRatingService();
    const existingRow = {
      id: 'rating-1',
      workspaceId: 'workspace-1',
      target: 'example.com',
      date: new Date('2026-06-10T00:00:00.000Z'),
      domainRating: 42.4,
    };

    mockedPrisma.workspace.findUnique.mockResolvedValue({ domainRatingTarget: 'example.com' } as any);
    mockedPrisma.ahrefsDomainRating.findUnique.mockResolvedValue(existingRow as any);

    await expect(service.syncWorkspaceDomainRating('workspace-1', { date: '2026-06-10' })).resolves.toBe(existingRow);

    expect(mockedAxios.get).not.toHaveBeenCalled();
    expect(mockedPrisma.ahrefsDomainRating.upsert).not.toHaveBeenCalled();
  });

  it('returns a configured report with no latest point when a domain has no saved readings yet', async () => {
    const service = new DomainRatingService();

    mockedPrisma.workspace.findUnique.mockResolvedValue({ domainRatingTarget: 'example.com' } as any);
    mockedPrisma.ahrefsDomainRating.findMany.mockResolvedValue([] as any);
    mockedPrisma.ahrefsDomainRating.findFirst.mockResolvedValue(null);

    await expect(service.getWorkspaceDomainRatingReport('workspace-1', {
      startDate: '2026-06-01',
      endDate: '2026-06-10',
    })).resolves.toEqual({
      change: null,
      configured: true,
      latest: null,
      points: [],
      target: 'example.com',
    });
  });
});
