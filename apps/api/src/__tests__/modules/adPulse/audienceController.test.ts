const mockIngestPublicEvent = jest.fn();
const mockAssertActiveSubscription = jest.fn();
const mockMergePeople = jest.fn();

jest.mock('../../../modules/adPulse/audience/audienceIngestionService', () => ({
  audienceIngestionService: {
    ingestPublicEvent: mockIngestPublicEvent,
  },
}));

jest.mock('../../../modules/adPulse/audience/audienceQueryService', () => ({
  audienceQueryService: {
    mergePeople: mockMergePeople,
  },
}));

jest.mock('../../../modules/adPulse/events/webhookSecretService', () => ({
  webhookSecretService: {},
}));

jest.mock('../../../modules/adPulse/workspace/subscriptionAccess', () => ({
  assertActiveWorkspaceSubscription: mockAssertActiveSubscription,
}));

import { ingestPublicAudienceEvent, mergeAudiencePeople } from '../../../modules/adPulse/audience/audienceController';

describe('audienceController', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('accepts first-party audience events of a workspace with access', async () => {
    const body = {
      eventType: 'signup',
      externalId: 'visitor-1',
    };
    mockIngestPublicEvent.mockResolvedValue({
      duplicate: false,
      personId: 'person-1',
      eventId: 'event-1',
    });
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await ingestPublicAudienceEvent({
      audienceProjectId: 'project-1',
      audienceWorkspaceId: 'workspace-1',
      body,
    } as any, res);

    expect(mockAssertActiveSubscription).toHaveBeenCalledWith({ id: 'workspace-1', ownerUserId: 'project-1' });
    expect(mockIngestPublicEvent).toHaveBeenCalledWith({
      ...body,
      projectId: 'project-1',
      workspaceId: 'workspace-1',
      rawPayload: body,
    });
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      accepted: true,
      duplicate: false,
      personId: 'person-1',
      eventId: 'event-1',
    });
  });

  it('stores nothing for a workspace without access', async () => {
    mockAssertActiveSubscription.mockRejectedValueOnce(new Error('no access'));
    await expect(ingestPublicAudienceEvent({ audienceProjectId: 'project-1', audienceWorkspaceId: 'workspace-1', body: {} } as any, {} as any)).rejects.toThrow('no access');
    expect(mockIngestPublicEvent).not.toHaveBeenCalled();
  });

  it('returns 200 for duplicate first-party audience events', async () => {
    mockIngestPublicEvent.mockResolvedValue({
      duplicate: true,
      personId: 'person-1',
      eventId: 'event-1',
    });
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as any;

    await ingestPublicAudienceEvent({
      audienceProjectId: 'project-1',
      body: { eventType: 'signup' },
    } as any, res);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('scopes audience mutations to the workspace owner and keeps actor identity separate', async () => {
    mockMergePeople.mockResolvedValue({ id: 'person-1' });
    const res = { json: jest.fn() } as any;

    await mergeAudiencePeople({
      user: { id: 'caller-1' },
      workspace: {
        id: 'workspace-1',
        ownerUserId: 'owner-1',
      },
      params: { id: 'person-1' },
      body: { duplicatePersonId: 'person-2' },
    } as any, res);

    expect(mockMergePeople).toHaveBeenCalledWith({ userId: 'owner-1', workspaceId: 'workspace-1' }, 'person-1', 'person-2', 'caller-1');
    expect(res.json).toHaveBeenCalledWith({ id: 'person-1' });
  });
});
