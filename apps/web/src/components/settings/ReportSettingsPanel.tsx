import { useMemo, useState, type FormEvent } from 'react';
import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';
import { resolveAccountInterpretation } from '../../lib/accountInterpretation';
import { adPulseApi } from '../../lib/api';
import {
  buildAccountModeMismatchNote,
  interpretVisibleCampaignOutcomes,
} from '../../lib/conversionOutcomeInterpretation';
import { DEFAULT_CUSTOM_REPORT_TEMPLATE } from '../../lib/customReportTemplate';
import { trackEvent } from '../../lib/telemetry';
import type { IntegrationItem, LatestReport, ReportConfig } from '../../lib/types';
import { CustomReportEditor } from './CustomReportEditor';
import { CustomReportHelpDialog } from './CustomReportHelpDialog';
import { ReportScopeNotice } from './ReportScopeNotice';
import { TelegramReportDelivery } from './TelegramReportDelivery';
import { timezones, withCurrent } from './settingsOptions';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const funnelTypeOptions: Array<{ value: NonNullable<ReportConfig['funnelType']>; label: string }> = [
  { value: 'directResponse', label: 'Direct response' },
  { value: 'leadGenDelayedConversion', label: 'Lead gen / delayed conversion' },
  { value: 'audienceGrowth', label: 'Audience growth / creator / infobiz' },
];
const primaryKpiOptions: Array<{ value: NonNullable<ReportConfig['primaryKpi']>; label: string }> = [
  { value: 'purchase', label: 'Purchase' },
  { value: 'lead', label: 'Lead' },
  { value: 'signup', label: 'Signup' },
  { value: 'costPerFollower', label: 'Cost per follower' },
  { value: 'messagingConversation', label: 'Messaging conversation' },
  { value: 'engagement', label: 'Engagement / audience growth' },
  { value: 'audienceGrowth', label: 'Audience growth' },
];

/** The report form. The page keeps its input, so that saving another form does not lose it. */
export function ReportSettingsPanel({ config, emailUnavailableReason, feedback, integrations, latestReport, onChange, readOnly, reloadIntegrations, telegramConfigured, token, workspaceId }: {
  config: ReportConfig;
  /** Why email delivery cannot be chosen. Null when it can. */
  emailUnavailableReason: string | null;
  feedback: SettingsFeedback;
  integrations: IntegrationItem[];
  latestReport: LatestReport | null;
  onChange: (config: ReportConfig | ((current: ReportConfig | null) => ReportConfig | null)) => void;
  readOnly: boolean;
  reloadIntegrations: () => Promise<void>;
  telegramConfigured: boolean;
  token: string;
  workspaceId: string;
}) {
  const [isSaving, setIsSaving] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const interpretation = resolveAccountInterpretation(config);
  const primaryKpiMode = config.primaryKpiMode ?? (config.primaryKpi ? 'manual' : 'auto');
  const outcomeMismatchNote = useMemo(() => (latestReport?.conversionBreakdown
    ? buildAccountModeMismatchNote(
      interpretVisibleCampaignOutcomes(latestReport.conversionBreakdown, latestReport.rows),
      config,
      latestReport.summary,
    )
    : null), [config, latestReport]);

  function setDeliveryChannel(channel: ReportConfig['deliveryChannels'][number], isEnabled: boolean) {
    const otherChannels = config.deliveryChannels.filter((value) => value !== channel);
    onChange({ ...config, deliveryChannels: isEnabled ? [...otherChannels, channel] : otherChannels });
  }

  function setReportContentMode(reportContentMode: NonNullable<ReportConfig['reportContentMode']>) {
    onChange({ ...config, reportContentMode, customReportTemplate: config.customReportTemplate || DEFAULT_CUSTOM_REPORT_TEMPLATE });
  }

  function handleFunnelTypeChange(funnelType: NonNullable<ReportConfig['funnelType']>) {
    const { primaryKpi } = resolveAccountInterpretation({ funnelType, primaryKpi: primaryKpiMode === 'manual' ? config.primaryKpi : null });
    onChange({ ...config, funnelType, primaryKpi, primaryKpiMode });
  }

  function handlePrimaryKpiChange(value: string) {
    const automatic = value === 'auto';
    onChange({
      ...config,
      primaryKpiMode: automatic ? 'auto' : 'manual',
      primaryKpi: automatic ? resolveAccountInterpretation({ funnelType: config.funnelType }).primaryKpi
        : value as NonNullable<ReportConfig['primaryKpi']>,
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly) return;

    await feedback.run({
      area: 'settings_report_config',
      fallbackMessage: 'Failed to save settings',
      setBusy: setIsSaving,
      action: async () => {
        await adPulseApi.updateReportConfig(token, config);
        const savedConfig = await adPulseApi.getReportConfig(token, workspaceId).catch(() => null);
        trackEvent('report_settings_saved', {
          reportPeriod: config.reportPeriod,
          comparisonMode: config.comparisonMode,
          deliveryCadence: config.deliveryCadence,
          deliveryChannels: config.deliveryChannels,
          reportContentMode: config.reportContentMode || 'standard',
        });
        if (savedConfig) onChange((current) => current && { ...current, scopeStatus: savedConfig.scopeStatus });
        feedback.showMessage('Report settings saved.');
      },
    });
  }

  return (
    <>
      <section className="panel-card">
        <h3>Report settings</h3>
        {readOnly ? <p className="muted-text">Report delivery and integrations are read-only in guest workspaces.</p> : null}
        {config.scopeStatus && config.scopeStatus.state !== 'ready' && (config.scopeStatus.explicit || config.scopeStatus.unavailableAccounts.length > 0) ? (
          <ReportScopeNotice
            canChange={!readOnly}
            onChangeScope={(scope) => onChange({ ...config, ...scope })}
            status={config.scopeStatus}
          />
        ) : null}
        <form className="settings-form" onSubmit={handleSubmit}>
          <fieldset className="settings-fieldset" disabled={readOnly}>
          <label>
            Timezone
            <select value={config.timezone} onChange={(event) => onChange({ ...config, timezone: event.target.value })}>
              {withCurrent(timezones, config.timezone).map((timezone) => (
                <option key={timezone} value={timezone}>
                  {timezone}
                </option>
              ))}
            </select>
          </label>
          <label>
            Delivery time
            <input type="time" value={config.deliveryTime} onChange={(event) => onChange({ ...config, deliveryTime: event.target.value })} />
          </label>
          <label>
            Delivery cadence
            <select value={config.deliveryCadence} onChange={(event) => onChange({ ...config, deliveryCadence: event.target.value as ReportConfig['deliveryCadence'] })}>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          {config.deliveryCadence === 'weekly' ? (
            <label>
              Delivery weekday
              <select value={config.deliveryWeekday} onChange={(event) => onChange({ ...config, deliveryWeekday: Number(event.target.value) })}>
                {weekdays.map((day, index) => (
                  <option key={day} value={index}>{day}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            Report period
            <select value={config.reportPeriod} onChange={(event) => onChange({ ...config, reportPeriod: event.target.value as ReportConfig['reportPeriod'] })}>
              <option value="yesterday">Yesterday</option>
              <option value="last3Days">Last 3 days</option>
              <option value="last7Days">Last 7 days</option>
            </select>
          </label>
          <label>
            Comparison
            <select value={config.comparisonMode} onChange={(event) => onChange({ ...config, comparisonMode: event.target.value as ReportConfig['comparisonMode'] })}>
              <option value="none">None</option>
              <option value="previousPeriod">Vs previous period</option>
              <option value="previousDay">Vs previous day (longer reports: previous period)</option>
            </select>
          </label>
          <label>
            Funnel type
            <select
              value={config.funnelType || interpretation.funnelType}
              onChange={(event) => handleFunnelTypeChange(event.target.value as NonNullable<ReportConfig['funnelType']>)}
            >
              {funnelTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label>
            Primary KPI
            <select
              value={primaryKpiMode === 'auto' ? 'auto' : interpretation.primaryKpi}
              onChange={(event) => handlePrimaryKpiChange(event.target.value)}
            >
              <option value="auto">Funnel default ({primaryKpiOptions.find(({ value }) => value === resolveAccountInterpretation({ funnelType: config.funnelType }).primaryKpi)?.label})</option>
              {primaryKpiOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <p className="muted-text">{interpretation.narrative} {interpretation.detail}</p>
          {outcomeMismatchNote ? <p className="muted-text">Latest report check: {outcomeMismatchNote}</p> : null}

          <div className="custom-report-mode">
            <strong>Report content</strong>
            <p className="muted-text">Choose whether email and Telegram deliveries use AdPulse's KPI-led report copy or your own template.</p>
            <div className="custom-report-mode__choices">
              <label className="report-content-option">
                <input
                  checked={(config.reportContentMode || 'standard') === 'standard'}
                  name="reportContentMode"
                  onChange={() => setReportContentMode('standard')}
                  type="radio"
                />
                <span>
                  <strong>AdPulse report</strong>
                  <span>Use our report text based on your selected primary KPI.</span>
                </span>
              </label>
              <label className="report-content-option">
                <input
                  checked={config.reportContentMode === 'custom'}
                  name="reportContentMode"
                  onChange={() => setReportContentMode('custom')}
                  type="radio"
                />
                <span>
                  <strong>Custom report</strong>
                  <span>Write your own message using approved metric codes.</span>
                </span>
              </label>
            </div>
          </div>

          {config.reportContentMode === 'custom' ? (
            <CustomReportEditor
              onChange={(customReportTemplate) => onChange({ ...config, customReportTemplate })}
              onOpenHelp={() => setIsHelpOpen(true)}
              template={config.customReportTemplate || ''}
            />
          ) : null}

          <div>
            <strong>Email delivery</strong>
            <div className="checkbox-list">
              <label className="checkbox-row">
                <input
                  checked={config.deliveryChannels.includes('email')}
                  disabled={Boolean(emailUnavailableReason) && !config.deliveryChannels.includes('email')}
                  onChange={(event) => setDeliveryChannel('email', event.target.checked)}
                  type="checkbox"
                />
                <span>Email</span>
              </label>
              {/* Nobody can connect a Slack channel for reports. A stored choice has to be removable. */}
              {config.deliveryChannels.includes('slack') ? (
                <label className="checkbox-row">
                  <input checked onChange={() => setDeliveryChannel('slack', false)} type="checkbox" />
                  <span>Slack</span>
                </label>
              ) : null}
            </div>
            <p className="muted-text">{emailUnavailableReason || 'Every report email also includes a one-click link to stop only report emails.'}</p>
          </div>

          <TelegramReportDelivery
            feedback={feedback}
            isConfigured={telegramConfigured}
            isEnabled={config.deliveryChannels.includes('telegram')}
            onEnabledChange={(isEnabled) => setDeliveryChannel('telegram', isEnabled)}
            readOnly={readOnly}
            reloadStatus={reloadIntegrations}
            status={integrations.find((item) => item.platform === 'telegram')?.status}
            token={token}
            workspaceId={workspaceId}
          />

          <label className="toggle-row">
            <input checked={config.isEnabled} onChange={(event) => onChange({ ...config, isEnabled: event.target.checked })} type="checkbox" />
            <span>Enable scheduled reports</span>
          </label>

          <button className="primary-button" disabled={isSaving || readOnly} type="submit">
            {isSaving ? 'Saving...' : 'Save report settings'}
          </button>
          </fieldset>
        </form>
      </section>

      {isHelpOpen ? <CustomReportHelpDialog onClose={() => setIsHelpOpen(false)} /> : null}
    </>
  );
}
