// The only module that a commercial edition imports. It lists what such an edition needs today, and nothing for later.
// Changing or removing an export breaks that edition, so treat it like a public API.

export { renderAdPulse } from './renderAdPulse';
export type { WebExtension, WebTelemetry } from './webExtension';
export type { ProtectedFormId } from './components/ProtectedForm';
export { lazyPage } from './lib/lazyPage';

export { useAuth } from './context/AuthContext';
export { useWorkspace } from './context/WorkspaceContext';
export { MetricCard } from './components/MetricCard';
export { StatusBadge } from './components/StatusBadge';
export { DateRangePicker } from './components/filters/DateRangePicker';

/** Sends JSON and empty-response requests with the app session, workspace, and token refresh. */
export { downloadFile, request, requestEmpty, storedReportsApi } from './lib/api';
export { getStoredAttributionContext } from './lib/attribution';
export { browserRoute } from './lib/browserRoutes';
export { getQuickDateRange } from './lib/dateRanges';
export type { DateRangeValue } from './lib/dateRanges';
export { formatMoney, formatNumber, formatRelativeDate } from './lib/formatters';
export { formatReportDateRange, validateReportDateRange } from './lib/reportDateRange';
/** For a page that an edition renders without the app. */
export { initializeThemePreference } from './lib/theme';
export { captureFrontendException, clearLegacyAnalyticsStorage, privatePostHogOptions, trackEvent } from './lib/telemetry';
export type { AttributionContext, AttributionData, WorkspaceSummary } from './lib/types';
