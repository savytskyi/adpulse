const mockHandleEventsRequest = jest.fn();

jest.mock('../../../modules/adPulse/socialAudience/slackService', () => ({
  slackAudienceService: {
    handleEventsRequest: mockHandleEventsRequest,
  },
}));

import { slackEventsWebhook } from '../../../modules/adPulse/socialAudience/slackAudienceController';

describe('Slack audience controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns Slack URL verification challenges as plain text', async () => {
    mockHandleEventsRequest.mockResolvedValue({ challenge: 'challenge-token' });
    const req = { rawBody: '{}', body: {} } as any;
    const res = {
      type: jest.fn().mockReturnThis(),
      send: jest.fn(),
      json: jest.fn(),
    } as any;

    await slackEventsWebhook(req, res);

    expect(res.type).toHaveBeenCalledWith('text/plain');
    expect(res.send).toHaveBeenCalledWith('challenge-token');
    expect(res.json).not.toHaveBeenCalled();
  });
});
