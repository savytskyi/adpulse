import { useEffect, useState } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { adPulseApi } from '../../lib/api';
import { trackEvent } from '../../lib/telemetry';
import type { IntegrationItem } from '../../lib/types';
import { StatusBadge } from '../StatusBadge';

const STATUS_CHECK_INTERVAL_MS = 2500;
const MAX_STATUS_CHECKS = 10;

export function TelegramReportDelivery({ feedback: { isActive, run, showMessage }, isConfigured, isEnabled, onEnabledChange, readOnly, reloadStatus, status, token, workspaceId }: {
  feedback: SettingsFeedback;
  /** False when this server has no report bot. */
  isConfigured: boolean;
  isEnabled: boolean;
  onEnabledChange: (isEnabled: boolean) => void;
  readOnly: boolean;
  reloadStatus: () => Promise<void>;
  status: IntegrationItem['status'] | undefined;
  token: string;
  workspaceId: string;
}) {
  const [connectLink, setConnectLink] = useState<string | null>(null);
  const isConnected = status === 'CONNECTED';

  // The person finishes the connection in Telegram, so the page asks until it is there.
  useEffect(() => {
    if (!connectLink) return undefined;
    if (isConnected) {
      setConnectLink(null);
      return undefined;
    }

    let checks = 0;
    const intervalId = window.setInterval(() => {
      checks += 1;
      void reloadStatus();
      if (checks >= MAX_STATUS_CHECKS) window.clearInterval(intervalId);
    }, STATUS_CHECK_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [connectLink, isConnected, reloadStatus]);

  async function handleConnect() {
    await run({
      area: 'settings_telegram_connect',
      fallbackMessage: 'Unable to connect Telegram',
      action: async () => {
        const { deepLink } = await adPulseApi.connectTelegram(token, workspaceId);
        trackEvent('telegram_connect_requested');
        if (!isActive()) return;

        setConnectLink(deepLink);
        window.open(deepLink, '_blank', 'noopener,noreferrer');
      },
    });
  }

  async function handleTest() {
    await run({
      area: 'settings_telegram_test',
      fallbackMessage: 'Unable to send Telegram test message',
      action: async () => {
        await adPulseApi.testTelegram(token, workspaceId);
        trackEvent('telegram_test_requested');
        showMessage('Telegram test message sent.');
        if (isActive()) await reloadStatus();
      },
    });
  }

  return (
    <div>
      <div className="section-header">
        <div>
          <strong>Telegram report delivery</strong>
          <p className="muted-text">Use the AdPulse report bot for scheduled summaries and quick on-demand report buttons. Telegram channel and bot tracking stays in Integrations.</p>
        </div>
        <StatusBadge status={status || 'pending'} />
      </div>
      <div className="button-row">
        <button className="secondary-button" disabled={readOnly || !isConfigured} onClick={() => void handleConnect()} type="button">
          {isConnected ? 'Reconnect Telegram' : 'Connect Telegram'}
        </button>
        <button className="secondary-button" disabled={readOnly || !isConfigured || !isConnected} onClick={() => void handleTest()} type="button">
          Send test message
        </button>
      </div>
      {isConnected ? <p className="muted-text">Use reconnect only when you want to generate a fresh Telegram link for this workspace.</p> : null}
      {!isConfigured ? <p className="muted-text">This server has no Telegram report bot. Ask your operator to set one up.</p> : null}
      {isConfigured && !isConnected && !connectLink ? (
        <p className="muted-text">Generate the one-time Telegram link here. A plain /start message will not connect this workspace.</p>
      ) : null}
      {connectLink ? (
        <div className="telegram-connect-callout" role="status">
          <strong>Telegram link ready</strong>
          <p>Use this generated link to finish setup.</p>
          <a className="telegram-connect-link" href={connectLink} rel="noreferrer" target="_blank">
            Open Telegram to connect
          </a>
        </div>
      ) : null}
      <label className="toggle-row">
        <input
          checked={isEnabled}
          disabled={!isConnected && !isEnabled}
          onChange={(event) => onEnabledChange(event.target.checked)}
          type="checkbox"
        />
        <span>Enable Telegram delivery</span>
      </label>
      {isConfigured && !isConnected ? <p className="muted-text">Connect Telegram before enabling Telegram delivery.</p> : null}
    </div>
  );
}
