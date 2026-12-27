import type { ReportDataReader } from '../reportData/reportDataReader';
import { TelegramTrackingReports } from './telegramTrackingReports';
import { TelegramTrackingSettings } from './telegramTrackingSettings';
import { listTrackedLinks, createTrackedLink, updateTrackedLink } from './telegramTrackedLinks';
import { resolveRedirect } from './telegramTrackingRedirect';
import { TelegramTrackingIngress } from './telegramTrackingIngress';
import { recordDailyMemberCountSnapshots } from './telegramTrackingSnapshots';

// Entry point for controllers, reporting, and the snapshot scheduler.
export class TelegramTrackingService {
  private readonly settings = new TelegramTrackingSettings();
  private readonly ingress = new TelegramTrackingIngress();
  private readonly reports: TelegramTrackingReports;

  constructor(spendReader?: Pick<ReportDataReader, 'getDailySpendRows'>) {
    this.reports = new TelegramTrackingReports(spendReader);
  }

  getAudienceSourceMetadata(...args: Parameters<TelegramTrackingReports['getAudienceSourceMetadata']>) {
    return this.reports.getAudienceSourceMetadata(...args);
  }

  getDailyAudienceRows(...args: Parameters<TelegramTrackingReports['getDailyAudienceRows']>) {
    return this.reports.getDailyAudienceRows(...args);
  }

  getSettings(...args: Parameters<TelegramTrackingSettings['getSettings']>) {
    return this.settings.getSettings(...args);
  }

  updateSettings(...args: Parameters<TelegramTrackingSettings['updateSettings']>) {
    return this.settings.updateSettings(...args);
  }

  listTrackedLinks(...args: Parameters<typeof listTrackedLinks>) {
    return listTrackedLinks(...args);
  }

  connectChannel(...args: Parameters<TelegramTrackingSettings['connectChannel']>) {
    return this.settings.connectChannel(...args);
  }

  createTrackedLink(...args: Parameters<typeof createTrackedLink>) {
    return createTrackedLink(...args);
  }

  updateTrackedLink(...args: Parameters<typeof updateTrackedLink>) {
    return updateTrackedLink(...args);
  }

  resolveRedirect(...args: Parameters<typeof resolveRedirect>) {
    return resolveRedirect(...args);
  }

  handleCustomerBotWebhook(...args: Parameters<TelegramTrackingIngress['handleCustomerBotWebhook']>) {
    return this.ingress.handleCustomerBotWebhook(...args);
  }

  handleChannelTrackerWebhook(...args: Parameters<TelegramTrackingIngress['handleChannelTrackerWebhook']>) {
    return this.ingress.handleChannelTrackerWebhook(...args);
  }

  recordDailyMemberCountSnapshots(...args: Parameters<typeof recordDailyMemberCountSnapshots>) {
    return recordDailyMemberCountSnapshots(...args);
  }

  getReport(...args: Parameters<TelegramTrackingReports['getReport']>) {
    return this.reports.getReport(...args);
  }
}

export const telegramTrackingService = new TelegramTrackingService();
