import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AudienceWebhookCard } from './AudienceWebhookCard';

const webhook = {
  endpointUrl: 'https://api.example.com/audience/webhook',
  projectId: 'project-1',
  secretPreview: 'sec_...',
  secretToken: null,
  rotatedAt: null,
  lastUsedAt: null,
  createdAt: '2026-04-11T00:00:00.000Z',
  examples: {
    curl: 'curl example',
    js: 'fetch example',
    payloads: { signup: { eventType: 'signup' } },
  },
};

describe('AudienceWebhookCard', () => {
  it('shows safe secret preview copy and handles secret rotation', async () => {
    const handleRotate = vi.fn();
    render(<AudienceWebhookCard onRotateSecret={handleRotate} rotating={false} webhook={webhook} />);

    expect(screen.getByText('sec_...')).toBeInTheDocument();
    expect(screen.getByText(/full token is shown only immediately/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Rotate secret' }));
    expect(handleRotate).toHaveBeenCalledOnce();
  });

  it('disables rotation while rotating', () => {
    render(<AudienceWebhookCard onRotateSecret={() => undefined} rotating webhook={webhook} />);

    expect(screen.getByRole('button', { name: 'Rotating...' })).toBeDisabled();
  });
});
