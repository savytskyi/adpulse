import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { MessagingIntegrationsSection } from './MessagingIntegrationsSection';
import type { MessagingIntegrationsOverview } from '../../lib/types';

const overview: MessagingIntegrationsOverview = {
  providers: [
    {
      provider: 'whatsapp_business_messaging',
      label: 'WhatsApp Business Messaging',
      status: 'DISCONNECTED',
      permissionStatus: 'Requires WhatsApp Business Platform setup, webhook verification, App Review permissions, and explicit webhook subscription for connected WABAs.',
      tracks: 'WhatsApp Business conversation starts, first inbound/outbound milestones, replies, and tracked entry tokens while redacting or hashing message identifiers.',
      lastEventReceivedAt: null,
      setupPath: null,
      isActionable: true,
      webhookStatus: 'not_configured',
      webhookUrl: '/api/ad-pulse/integrations/whatsapp-messaging/webhook',
      requiredPermissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
    },
    {
      provider: 'instagram_messaging',
      label: 'Instagram Messaging',
      status: 'NEEDS_REVIEW',
      permissionStatus: 'Requires Instagram messaging permissions and webhook subscription. AdPulse records user IDs and timestamps after customers message your business; it does not send DMs. App roles can test before App Review; production use requires approved Meta permissions.',
      tracks: 'Instagram DM conversation starts and first replies for conversation-to-purchase timing after a messaging connection is approved.',
      lastEventReceivedAt: null,
      setupPath: null,
      isActionable: false,
      webhookStatus: 'not_configured',
      requiredPermissions: ['instagram_manage_messages'],
    },
    {
      provider: 'facebook_messenger',
      label: 'Facebook Messenger',
      status: 'NEEDS_REVIEW',
      permissionStatus: 'Requires Messenger permissions and Page webhook subscription.',
      tracks: 'Facebook Page Messenger conversation starts and replies.',
      lastEventReceivedAt: null,
      setupPath: null,
      isActionable: false,
      webhookStatus: 'not_configured',
      requiredPermissions: ['pages_messaging'],
    },
  ],
};

describe('MessagingIntegrationsSection', () => {
  it('submits WhatsApp manual setup without claiming Meta insights are messaging connections', async () => {
    const user = userEvent.setup();
    const onWhatsAppManualConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onWhatsAppManualConnect={onWhatsAppManualConnect}
          overview={overview}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand WhatsApp Business Messaging' }));
    const whatsappCard = document.getElementById('integration-messaging-whatsapp-business-messaging')!;
    expect(whatsappCard).toBeInTheDocument();
    await user.type(within(whatsappCard).getByLabelText('Display name'), 'Main sales line');
    await user.type(within(whatsappCard).getByLabelText('WABA ID'), 'waba-1');
    await user.type(within(whatsappCard).getByLabelText('Phone number ID'), 'phone-number-1');
    await user.type(within(whatsappCard).getByLabelText('Webhook verify token'), 'verify-token-1');
    await user.click(within(whatsappCard).getByRole('button', { name: 'Save WhatsApp setup' }));

    await waitFor(() => expect(onWhatsAppManualConnect).toHaveBeenCalledWith(expect.objectContaining({
      displayName: 'Main sales line',
      wabaId: 'waba-1',
      phoneNumberId: 'phone-number-1',
      webhookVerifyToken: 'verify-token-1',
      permissions: ['business_management', 'whatsapp_business_management', 'whatsapp_business_messaging'],
    })));
    expect(await screen.findByText('WhatsApp setup saved')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand Instagram Messaging' }));
    const instagramCard = document.getElementById('integration-messaging-instagram-messaging')!;
    expect(screen.getByText(/Requires Instagram messaging permissions and webhook subscription/i)).toBeInTheDocument();
    expect(screen.getByText(/AdPulse stores the user ID and timing for attribution; it does not send messages/i)).toBeInTheDocument();
    expect(within(instagramCard).getByText('Status: disconnected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Expand Facebook Messenger' }));
    const messengerCard = document.getElementById('integration-messaging-facebook-messenger')!;
    expect(within(messengerCard).getByText('Status: disconnected')).toBeInTheDocument();
  });

  it('starts WhatsApp OAuth and connects selected discovered phone numbers', async () => {
    const user = userEvent.setup();
    const onWhatsAppOAuthConnect = vi.fn().mockResolvedValue(undefined);
    const onWhatsAppAccountsSelect = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onWhatsAppAccountsSelect={onWhatsAppAccountsSelect}
          onWhatsAppOAuthConnect={onWhatsAppOAuthConnect}
          overview={overview}
          whatsAppMessagingAccounts={{
            isConfigured: true,
            authStatus: 'CONNECTED',
            accounts: [{
              id: 'whatsapp_business:waba-1:phone-number-1',
              wabaId: 'waba-1',
              phoneNumberId: 'phone-number-1',
              displayName: 'Main sales line',
              isConnected: false,
              status: 'DISCONNECTED',
              lastError: null,
              metadata: { wabaName: 'Brand WABA' },
            }],
            selectedAccountIds: [],
          }}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand WhatsApp Business Messaging' }));
    const whatsappCard = document.getElementById('integration-messaging-whatsapp-business-messaging')!;

    await user.click(within(whatsappCard).getByRole('button', { name: 'Connect WhatsApp' }));
    await waitFor(() => expect(onWhatsAppOAuthConnect).toHaveBeenCalledTimes(1));

    await user.click(within(whatsappCard).getByLabelText('Connect Main sales line'));
    await user.click(within(whatsappCard).getByRole('button', { name: 'Connect selected WhatsApp numbers' }));

    await waitFor(() => expect(onWhatsAppAccountsSelect).toHaveBeenCalledWith(['whatsapp_business:waba-1:phone-number-1']));
    expect(await screen.findByText('WhatsApp setup saved')).toBeInTheDocument();
  });

  it('clears WhatsApp secret fields when setup fails', async () => {
    const user = userEvent.setup();
    const onWhatsAppManualConnect = vi.fn().mockRejectedValue(new Error('Invalid token'));

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onWhatsAppManualConnect={onWhatsAppManualConnect}
          overview={overview}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand WhatsApp Business Messaging' }));
    const whatsappCard = document.getElementById('integration-messaging-whatsapp-business-messaging')!;
    const accessTokenInput = within(whatsappCard).getByLabelText('Access token');
    const verifyTokenInput = within(whatsappCard).getByLabelText('Webhook verify token');

    await user.type(within(whatsappCard).getByLabelText('Phone number ID'), 'phone-number-1');
    await user.type(accessTokenInput, 'secret-access-token');
    await user.type(verifyTokenInput, 'secret-verify-token');
    await user.click(within(whatsappCard).getByRole('button', { name: 'Save WhatsApp setup' }));

    expect(await screen.findByText('WhatsApp setup error')).toBeInTheDocument();
    await waitFor(() => {
      expect(accessTokenInput).toHaveValue('');
      expect(verifyTokenInput).toHaveValue('');
    });
  });

  it('renders the legacy Telegram messaging target id used by setup links', async () => {
    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          overview={{
            providers: [{
              provider: 'telegram_messaging',
              label: 'Telegram Messaging',
              status: 'DISCONNECTED',
              permissionStatus: 'Needs setup',
              tracks: 'Telegram private message milestones.',
              lastEventReceivedAt: null,
              setupPath: '/app/integrations?integrationType=messaging&integration=telegram#integration-messaging-telegram',
              isActionable: true,
            }],
          }}
        />
      </MemoryRouter>,
    );

    expect(document.getElementById('integration-messaging-telegram')).toBeInTheDocument();
  });

  it('submits separate Meta messaging manual setup for Instagram or Messenger', async () => {
    const user = userEvent.setup();
    const onMetaManualConnect = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onMetaManualConnect={onMetaManualConnect}
          overview={overview}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand Instagram Messaging' }));
    const instagramCard = document.getElementById('integration-messaging-instagram-messaging')!;
    await user.type(within(instagramCard).getByLabelText('Display name'), 'IG DMs');
    await user.type(within(instagramCard).getByLabelText('Provider account ID'), 'ig-account-1');
    await user.type(within(instagramCard).getByLabelText('Linked Facebook Page ID'), 'page-1');
    await user.type(within(instagramCard).getByLabelText('Webhook verify token'), 'verify-token-1');
    await user.click(within(instagramCard).getByRole('button', { name: 'Save Instagram Messaging setup' }));

    await waitFor(() => expect(onMetaManualConnect).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'instagram_messaging',
      providerAccountId: 'ig-account-1',
      displayName: 'IG DMs',
      webhookVerifyToken: 'verify-token-1',
      permissions: ['instagram_manage_messages', 'pages_manage_metadata', 'pages_read_engagement'],
      metadata: { setupSource: 'integrations_page', linkedPageId: 'page-1' },
    })));
    expect(await screen.findByText('Meta messaging setup saved')).toBeInTheDocument();
  });

  it('starts Facebook Login from Meta messaging cards', async () => {
    const user = userEvent.setup();
    const onMetaOAuthConnect = vi.fn();

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onMetaOAuthConnect={onMetaOAuthConnect}
          overview={overview}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand Instagram Messaging' }));
    const instagramCard = document.getElementById('integration-messaging-instagram-messaging')!;

    await user.click(within(instagramCard).getByRole('button', { name: 'Connect with Facebook' }));

    expect(onMetaOAuthConnect).toHaveBeenCalledWith('instagram_messaging');
    expect(within(instagramCard).getByText(/After connection, AdPulse subscribes connected Pages or Instagram accounts/i)).toBeInTheDocument();
    expect(within(instagramCard).getByText(/App admins, developers, and testers can test before App Review/i)).toBeInTheDocument();
  });

  it('selects discovered Meta messaging accounts separately from audience sources', async () => {
    const user = userEvent.setup();
    const onMetaAccountsSelect = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          metaMessagingAccounts={{
            instagram_messaging: {
              provider: 'instagram_messaging',
              isConfigured: true,
              authStatus: 'CONNECTED',
              selectedAccountIds: [],
              accounts: [{
                id: 'instagram_messaging:ig-1',
                provider: 'instagram_messaging',
                sourceProvider: 'instagram',
                providerAccountId: 'ig-1',
                displayName: '@brand',
                isConnected: false,
                status: 'DISCONNECTED',
                lastError: null,
                metadata: null,
              }],
            },
          }}
          onMetaAccountsSelect={onMetaAccountsSelect}
          overview={overview}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand Instagram Messaging' }));
    const instagramCard = document.getElementById('integration-messaging-instagram-messaging')!;

    await user.click(within(instagramCard).getByRole('checkbox', { name: 'Connect @brand' }));
    await user.click(within(instagramCard).getByRole('button', { name: 'Connect selected Instagram Messaging' }));

    await waitFor(() => expect(onMetaAccountsSelect).toHaveBeenCalledWith('instagram_messaging', ['instagram_messaging:ig-1']));
    expect(await screen.findByText('Meta messaging setup saved')).toBeInTheDocument();
  });

  it('disconnects connected Messaging providers from their cards', async () => {
    const user = userEvent.setup();
    const onDisconnect = vi.fn().mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <MessagingIntegrationsSection
          error={null}
          onDisconnect={onDisconnect}
          overview={{
            providers: [{
              ...overview.providers[0],
              status: 'CONNECTED',
              webhookStatus: 'configured',
            }],
          }}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole('button', { name: 'Collapse Messaging' }));
    await user.click(screen.getByRole('button', { name: 'Expand Messaging' }));
    const whatsappCard = document.getElementById('integration-messaging-whatsapp-business-messaging')!;
    await user.click(within(whatsappCard).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(onDisconnect).toHaveBeenCalledWith('whatsapp_business_messaging'));
    expect(await screen.findByText('Messaging disconnected')).toBeInTheDocument();
    expect(screen.getByText(/requested removal of the provider webhook subscription/i)).toBeInTheDocument();
  });
});
