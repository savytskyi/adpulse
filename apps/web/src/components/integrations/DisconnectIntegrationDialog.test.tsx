import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DisconnectIntegrationDialog } from './DisconnectIntegrationDialog';

describe('DisconnectIntegrationDialog', () => {
  it('stays out of the accessibility tree until opened', () => {
    render(
      <DisconnectIntegrationDialog
        confirmLabel="Disconnect Google"
        description="Reports will stop using Google Ads data until this workspace reconnects."
        isOpen={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        title="Disconnect Google Ads?"
      />,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('separates cancel, backdrop, and confirm actions for destructive disconnects', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <DisconnectIntegrationDialog
        confirmLabel="Disconnect Google"
        description="Reports will stop using Google Ads data until this workspace reconnects."
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        title="Disconnect Google Ads?"
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Disconnect Google Ads?' });
    expect(dialog).toHaveAccessibleDescription('Reports will stop using Google Ads data until this workspace reconnects.');

    await user.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Keep connected' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Disconnect Google' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
