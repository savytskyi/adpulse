import { useEffect, useMemo, useState } from 'react';
import { LuBot, LuLink, LuSend } from 'react-icons/lu';
import { CollapsibleCard, CollapsibleSection } from './CollapsibleIntegrationPanel';
import { formatRelativeDate } from '../../lib/formatters';
import type {
  TelegramTrackedLink,
  TelegramTrackedLinkInput,
  TelegramTrackedLinkUpdate,
  TelegramTrackingSettings,
  TelegramTrackingSettingsUpdate,
} from '../../lib/types';

type TelegramBotSettingsFormState = {
  botUsername: string;
};

type TelegramLinkFormState = {
  telegramChatConnectionId: string;
  destinationType: 'channel' | 'bot' | 'external';
  destinationUrl: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
  adPlatform: string;
  adAccountId: string;
  campaignId: string;
  adSetId: string;
  adId: string;
  isActive: boolean;
};

function formatTelegramHandle(username: string | null) {
  return username ? `@${username}` : null;
}

function buildDefaultLinkForm(settings: TelegramTrackingSettings | null): TelegramLinkFormState {
  const channelDestination = settings?.channels.find((chat) => chat.chatType !== 'bot') || null;
  const botDestination = settings?.channels.find((chat) => chat.chatType === 'bot') || null;

  return {
    telegramChatConnectionId: channelDestination?.id || botDestination?.id || '',
    destinationType: channelDestination ? 'channel' : botDestination ? 'bot' : 'external',
    destinationUrl: '',
    source: '',
    medium: '',
    campaign: '',
    content: '',
    term: '',
    adPlatform: '',
    adAccountId: '',
    campaignId: '',
    adSetId: '',
    adId: '',
    isActive: true,
  };
}

function buildBotSettingsForm(settings: TelegramTrackingSettings | null): TelegramBotSettingsFormState {
  return {
    botUsername: settings?.customerBotUsername ? `@${settings.customerBotUsername}` : '',
  };
}

function buildEditLinkForm(link: TelegramTrackedLink): TelegramLinkFormState {
  return {
    telegramChatConnectionId: link.telegramChatConnectionId,
    destinationType: link.destinationType,
    destinationUrl: link.destinationUrl || '',
    source: link.source || '',
    medium: link.medium || '',
    campaign: link.campaign || '',
    content: link.content || '',
    term: link.term || '',
    adPlatform: link.adPlatform || '',
    adAccountId: link.adAccountId || '',
    campaignId: link.campaignId || '',
    adSetId: link.adSetId || '',
    adId: link.adId || '',
    isActive: link.isActive,
  };
}

function toCreatePayload(form: TelegramLinkFormState): TelegramTrackedLinkInput {
  return {
    telegramChatConnectionId: form.telegramChatConnectionId,
    destinationType: form.destinationType,
    destinationUrl: form.destinationType === 'external' ? form.destinationUrl : null,
    source: form.source,
    medium: form.medium,
    campaign: form.campaign,
    content: form.content,
    term: form.term,
    adPlatform: form.adPlatform,
    adAccountId: form.adAccountId,
    campaignId: form.campaignId,
    adSetId: form.adSetId,
    adId: form.adId,
  };
}

function toUpdatePayload(form: TelegramLinkFormState): TelegramTrackedLinkUpdate {
  return {
    destinationUrl: form.destinationType === 'external' ? form.destinationUrl : null,
    source: form.source,
    medium: form.medium,
    campaign: form.campaign,
    content: form.content,
    term: form.term,
    adPlatform: form.adPlatform,
    adAccountId: form.adAccountId,
    campaignId: form.campaignId,
    adSetId: form.adSetId,
    adId: form.adId,
    isActive: form.isActive,
  };
}

export function TelegramTrackingPanel({
  expandSignal,
  id,
  links,
  onConnectChannel,
  onCreateLink,
  onUpdateSettings,
  onUpdateLink,
  readOnly = false,
  readOnlyMessage,
  settings,
}: {
  expandSignal?: string | null;
  id?: string;
  links: TelegramTrackedLink[];
  onConnectChannel: (channelUsername: string) => Promise<void>;
  onCreateLink: (input: TelegramTrackedLinkInput) => Promise<void>;
  onUpdateSettings: (input: TelegramTrackingSettingsUpdate) => Promise<void>;
  onUpdateLink: (linkId: string, input: TelegramTrackedLinkUpdate) => Promise<void>;
  readOnly?: boolean;
  readOnlyMessage?: string;
  settings: TelegramTrackingSettings | null;
}) {
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<TelegramTrackedLink | null>(null);
  const [channelUsername, setChannelUsername] = useState('');
  const [botSettingsForm, setBotSettingsForm] = useState<TelegramBotSettingsFormState>(() => buildBotSettingsForm(settings));
  const [linkForm, setLinkForm] = useState<TelegramLinkFormState>(() => buildDefaultLinkForm(settings));
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<'idle' | 'connect' | 'save'>('idle');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);

  const channelDestinations = useMemo(
    () => (settings?.channels || []).filter((chat) => chat.chatType !== 'bot'),
    [settings],
  );
  const botDestination = useMemo(
    () => (settings?.channels || []).find((chat) => chat.chatType === 'bot') || null,
    [settings],
  );

  useEffect(() => {
    setBotSettingsForm(buildBotSettingsForm(settings));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refresh with the same bot must not discard unsaved input
  }, [settings?.customerBotUsername]);

  const telegramStatus = settings?.customerBotForwardingStatus === 'configured' ? 'CONNECTED' : 'PENDING';
  const customerBotHandle = formatTelegramHandle(settings?.customerBotUsername || null);
  const trackingBotHandle = formatTelegramHandle(settings?.channelTrackerBotUsername || null) || 'the tracking bot of this server (your operator has not set one up yet)';
  const sectionStatus = settings?.customerBotForwardingStatus === 'configured' ? 'CONNECTED' : 'PENDING';
  const channelTrackingStatus = channelDestinations.length > 0 ? 'CONNECTED' : 'DISCONNECTED';
  const trackedLinksStatus = links.length > 0 ? 'CONNECTED' : 'DISCONNECTED';

  function openCreateLinkDialog() {
    setEditingLink(null);
    setActionError(null);
    setLinkForm(buildDefaultLinkForm(settings));
    setLinkDialogOpen(true);
  }

  function openEditLinkDialog(link: TelegramTrackedLink) {
    setEditingLink(link);
    setActionError(null);
    setLinkForm(buildEditLinkForm(link));
    setLinkDialogOpen(true);
  }

  async function handleConnectSubmit() {
    if (readOnly) {
      return;
    }

    try {
      setActionLoading('connect');
      setActionError(null);
      await onConnectChannel(channelUsername.trim());
      setChannelUsername('');
      setConnectDialogOpen(false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to connect Telegram channel');
    } finally {
      setActionLoading('idle');
    }
  }

  async function handleLinkSubmit() {
    if (readOnly) {
      return;
    }

    try {
      setActionLoading('save');
      setActionError(null);

      if (editingLink) {
        await onUpdateLink(editingLink.id, toUpdatePayload(linkForm));
      } else {
        await onCreateLink(toCreatePayload(linkForm));
      }

      setLinkDialogOpen(false);
      setEditingLink(null);
      setLinkForm(buildDefaultLinkForm(settings));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to save Telegram link');
    } finally {
      setActionLoading('idle');
    }
  }

  async function handleSettingsSubmit() {
    if (readOnly) {
      return;
    }

    try {
      setSettingsLoading(true);
      setSettingsError(null);
      await onUpdateSettings({
        botUsername: botSettingsForm.botUsername.trim(),
      });
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Unable to save Telegram tracking settings');
    } finally {
      setSettingsLoading(false);
    }
  }

  return (
    <CollapsibleSection
      expandSignal={expandSignal}
      headingId="telegram-tracking-heading"
      id={id}
      icon={<LuSend />}
      status={sectionStatus}
      subtitle="Set up customer bot tracking through forwarded events and keep Telegram report delivery separate in Settings."
      title="Telegram channel and bot tracking"
    >
      <div className="page-grid two-up integration-service-grid">
        <CollapsibleCard
          className="telegram-tracking-panel"
          icon={<LuBot />}
          status={telegramStatus}
          subtitle="Track /start activity for a customer-owned Telegram bot without taking over its webhook. Keep the customer's existing webhook and forward events into AdPulse."
          title="Existing Customer Bot Tracking"
        >
          <p className="muted-text">Configured customer bot: {customerBotHandle || 'not connected yet'}.</p>
          <p className="muted-text">Forwarding status: {settings?.customerBotForwardingStatus === 'configured' ? 'configured' : 'not configured'}.</p>
          {botDestination ? <p className="muted-text">Bot start tracking is ready for {botDestination.telegramChatTitle}.</p> : null}
          {settings?.customerBotConfiguredAt ? <p className="muted-text">Customer bot forwarding saved {formatRelativeDate(settings.customerBotConfiguredAt)}.</p> : null}
          <p className="muted-text">Keep the customer's existing webhook or bot platform flow in place. Forward raw Telegram updates or normalized <code>bot_start</code> events to AdPulse using the credentials below.</p>
          <label className="telegram-tracking-panel__field">
            Customer bot username
            <input
              autoComplete="off"
              disabled={readOnly}
              onChange={(event) => setBotSettingsForm((current) => ({ ...current, botUsername: event.target.value }))}
              placeholder="@yourbot"
              type="text"
              value={botSettingsForm.botUsername}
            />
          </label>

          {settings?.customerBotForwardingSecret ? (
            <div className="telegram-tracking-panel__note-card">
              <p><strong>Forwarding URL</strong></p>
              <p><code>{settings.customerBotForwardingUrl}</code></p>
              <p><strong>Signing secret</strong></p>
              <p><code>{settings.customerBotForwardingSecret}</code></p>
              <p>Send signed requests with <code>x-adpulse-timestamp</code>, <code>x-adpulse-nonce</code>, and <code>x-adpulse-signature</code>.</p>
            </div>
          ) : null}

          {settingsError ? <p className="muted-text">{settingsError}</p> : null}
          <div className="button-row">
            <button className="primary-button" disabled={readOnly || settingsLoading || !botSettingsForm.botUsername.trim()} onClick={() => void handleSettingsSubmit()} title={readOnly ? readOnlyMessage : undefined} type="button">
              {settingsLoading ? 'Saving...' : 'Save forwarding setup'}
            </button>
          </div>
        </CollapsibleCard>

        <CollapsibleCard
          className="telegram-tracking-panel"
          icon={<LuSend />}
          status="DISCONNECTED"
          subtitle="Customer-owned Telegram bot sending is disabled. AdPulse must not post into customer-owned bots, groups, or channels."
          title="Customer Bot Sender"
        >
          <p className="muted-text">This flow is intentionally disabled for security reasons. The only Telegram messages AdPulse can send are through the AdPulse reporter bot configured in Settings.</p>
        </CollapsibleCard>

        <CollapsibleCard
          className="telegram-tracking-panel"
          icon={<LuSend />}
          status={channelTrackingStatus}
          subtitle="Connect a channel or group to the dedicated AdPulse channel tracker bot to measure member growth and joins."
          title="Telegram channel tracking"
        >

          <div className="telegram-tracking-panel__steps">
            <p>1. Add {trackingBotHandle} as an admin in your Telegram channel or group.</p>
            <p>2. Give it invite-link permission.</p>
            <p>3. Connect the public @channelusername in AdPulse.</p>
          </div>

          <div className="button-row">
            <button className="primary-button" disabled={readOnly} onClick={() => setConnectDialogOpen(true)} title={readOnly ? readOnlyMessage : undefined} type="button">
              Connect channel or group
            </button>
          </div>

          {channelDestinations.length > 0 ? (
            <div className="table-shell telegram-tracking-panel__table-shell">
              <table aria-label="Connected Telegram channels and groups" className="campaign-table">
                <thead>
                  <tr>
                    <th>Destination</th>
                    <th>Type</th>
                    <th>Connected</th>
                  </tr>
                </thead>
                <tbody>
                  {channelDestinations.map((channel) => (
                    <tr key={channel.id}>
                      <td>
                        <div className="table-primary">{channel.telegramChatTitle}</div>
                        {channel.telegramChatUsername ? <div className="table-secondary">@{channel.telegramChatUsername}</div> : null}
                      </td>
                      <td>{channel.chatType}</td>
                      <td>{formatRelativeDate(channel.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted-text">No Telegram channels or groups are connected yet. Start with a public @channelusername to track member counts and joins. Bot tracking above can still run separately.</p>
          )}
        </CollapsibleCard>

        <CollapsibleCard
          className="telegram-tracking-panel"
          icon={<LuLink />}
          status={trackedLinksStatus}
          subtitle="Route Telegram invite and bot-start traffic through AdPulse so campaign attribution survives the handoff."
          title="Tracked Telegram links"
        >

          <div className="button-row">
            <button className="primary-button" disabled={readOnly || !settings?.channels.length} onClick={openCreateLinkDialog} title={readOnly ? readOnlyMessage : undefined} type="button">
              Create tracked link
            </button>
          </div>

          {links.length > 0 ? (
            <div className="table-shell telegram-tracking-panel__table-shell">
              <table aria-label="Tracked Telegram links" className="campaign-table">
                <thead>
                  <tr>
                    <th>Destination</th>
                    <th>Source</th>
                    <th>Campaign</th>
                    <th>Redirect</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {links.map((link) => (
                    <tr key={link.id}>
                      <td>
                        <div className="table-primary">{link.telegramChatTitle}</div>
                        <div className="table-secondary">{link.destinationType}</div>
                      </td>
                      <td>{link.source || 'Unspecified'}</td>
                      <td>{link.campaign || 'Unspecified'}</td>
                      <td className="telegram-tracking-panel__redirect-cell">
                        <a href={link.redirectUrl} rel="noreferrer" target="_blank">{link.redirectUrl}</a>
                      </td>
                      <td>{link.isActive ? 'Active' : 'Paused'}</td>
                      <td>
                        <button className="secondary-button telegram-tracking-panel__table-action" disabled={readOnly} onClick={() => openEditLinkDialog(link)} title={readOnly ? readOnlyMessage : undefined} type="button">
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted-text">Create a tracked link after connecting a bot or channel so AdPulse can attribute first-time users more reliably.</p>
          )}

          <div className="telegram-tracking-panel__note-card">
            <strong>What&apos;s the difference?</strong>
            <p>Channel tracking measures member count and join activity for channels or groups where the tracking bot is an admin.</p>
            <p>Bot tracking measures bot starts for the configured customer bot through forwarded events.</p>
            <p>Customer bot sender is disabled. AdPulse does not post into customer-owned Telegram assets.</p>
            <p>Tracked links help AdPulse attribute which ads or sources brought people into the channel or bot.</p>
            <p>Telegram report delivery in Settings stays separate from tracking.</p>
          </div>
        </CollapsibleCard>
      </div>

      {connectDialogOpen ? (
        <div className="integration-dialog-backdrop" onClick={() => setConnectDialogOpen(false)} role="presentation">
          <div
            aria-modal="true"
            className="panel-card integration-dialog"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <span className="eyebrow">Telegram setup</span>
            <h3 className="integration-dialog__title">Connect Telegram channel or group</h3>
            <p>Add {trackingBotHandle} as an admin with invite-link permission, then enter the public @channelusername below so AdPulse can track members and joins.</p>
            <label className="telegram-tracking-panel__field">
              Channel username
              <input disabled={readOnly} onChange={(event) => setChannelUsername(event.target.value)} placeholder="@yourchannel" type="text" value={channelUsername} />
            </label>
            {actionError ? <p className="muted-text">{actionError}</p> : null}
            <div className="integration-dialog__actions">
              <button className="secondary-button" onClick={() => setConnectDialogOpen(false)} type="button">
                Cancel
              </button>
              <button className="primary-button" disabled={readOnly || actionLoading === 'connect' || !channelUsername.trim()} onClick={() => void handleConnectSubmit()} title={readOnly ? readOnlyMessage : undefined} type="button">
                {actionLoading === 'connect' ? 'Connecting...' : 'Verify and connect'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {linkDialogOpen ? (
        <div className="integration-dialog-backdrop" onClick={() => setLinkDialogOpen(false)} role="presentation">
          <div
            aria-modal="true"
            className="panel-card integration-dialog telegram-tracking-panel__dialog"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <span className="eyebrow">Telegram link</span>
            <h3 className="integration-dialog__title">{editingLink ? 'Edit tracked link' : 'Create tracked link'}</h3>

            <label className="telegram-tracking-panel__field">
              Destination type
              <select
                disabled={readOnly || Boolean(editingLink)}
                onChange={(event) => setLinkForm((current) => ({ ...current, destinationType: event.target.value as TelegramLinkFormState['destinationType'] }))}
                value={linkForm.destinationType}
              >
                <option value="channel">Channel invite</option>
                {botDestination ? <option value="bot">Bot start</option> : null}
                <option value="external">External URL</option>
              </select>
            </label>

            <label className="telegram-tracking-panel__field">
              Destination
              <select
                disabled={readOnly || Boolean(editingLink)}
                onChange={(event) => setLinkForm((current) => ({ ...current, telegramChatConnectionId: event.target.value }))}
                value={linkForm.telegramChatConnectionId}
              >
                {linkForm.destinationType === 'channel'
                  ? channelDestinations.map((channel) => (
                      <option key={channel.id} value={channel.id}>{channel.telegramChatTitle}</option>
                    ))
                  : linkForm.destinationType === 'bot' && botDestination
                    ? <option value={botDestination.id}>{botDestination.telegramChatTitle}</option>
                    : <option value="">External redirect</option>}
              </select>
            </label>

            {linkForm.destinationType === 'external' ? (
              <label className="telegram-tracking-panel__field">
                External destination URL
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, destinationUrl: event.target.value }))} placeholder="https://example.com" type="url" value={linkForm.destinationUrl} />
              </label>
            ) : null}

            <div className="telegram-tracking-panel__grid">
              <label className="telegram-tracking-panel__field">
                Source
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, source: event.target.value }))} type="text" value={linkForm.source} />
              </label>
              <label className="telegram-tracking-panel__field">
                Medium
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, medium: event.target.value }))} type="text" value={linkForm.medium} />
              </label>
              <label className="telegram-tracking-panel__field">
                Campaign
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, campaign: event.target.value }))} type="text" value={linkForm.campaign} />
              </label>
              <label className="telegram-tracking-panel__field">
                Content
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, content: event.target.value }))} type="text" value={linkForm.content} />
              </label>
              <label className="telegram-tracking-panel__field">
                Term
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, term: event.target.value }))} type="text" value={linkForm.term} />
              </label>
              <label className="telegram-tracking-panel__field">
                Ad platform
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, adPlatform: event.target.value }))} placeholder="meta" type="text" value={linkForm.adPlatform} />
              </label>
              <label className="telegram-tracking-panel__field">
                Ad account ID
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, adAccountId: event.target.value }))} type="text" value={linkForm.adAccountId} />
              </label>
              <label className="telegram-tracking-panel__field">
                Campaign ID
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, campaignId: event.target.value }))} type="text" value={linkForm.campaignId} />
              </label>
              <label className="telegram-tracking-panel__field">
                Ad set ID
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, adSetId: event.target.value }))} type="text" value={linkForm.adSetId} />
              </label>
              <label className="telegram-tracking-panel__field">
                Ad ID
                <input disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, adId: event.target.value }))} type="text" value={linkForm.adId} />
              </label>
            </div>

            {editingLink ? (
              <label className="toggle-row telegram-tracking-panel__toggle-row">
                <input checked={linkForm.isActive} disabled={readOnly} onChange={(event) => setLinkForm((current) => ({ ...current, isActive: event.target.checked }))} type="checkbox" />
                <span>Keep this tracked link active</span>
              </label>
            ) : null}

            {actionError ? <p className="muted-text">{actionError}</p> : null}
            <div className="integration-dialog__actions">
              <button className="secondary-button" onClick={() => setLinkDialogOpen(false)} type="button">
                Cancel
              </button>
              <button className="primary-button" disabled={readOnly || actionLoading === 'save' || !linkForm.telegramChatConnectionId} onClick={() => void handleLinkSubmit()} title={readOnly ? readOnlyMessage : undefined} type="button">
                {actionLoading === 'save' ? 'Saving...' : editingLink ? 'Save changes' : 'Create link'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </CollapsibleSection>
  );
}
