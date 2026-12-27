import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import App from './App';
import { captureAttributionFromBrowser } from './lib/attribution';
import { clearLegacyIntegrationOAuthWorkspace } from './lib/integrationOAuthWorkspace';
import { initTelemetry } from './lib/telemetry';
import { initializeThemePreference } from './lib/theme';
import { communityExtension, installWebExtension, type WebExtension } from './webExtension';
import './styles.css';

/** Starts the web app. A commercial edition passes its extension; the community edition passes nothing. */
export function renderAdPulse(extension: WebExtension = communityExtension) {
  installWebExtension(extension);
  initializeThemePreference();
  clearLegacyIntegrationOAuthWorkspace();
  if (extension.capturesSignupAttribution) captureAttributionFromBrowser();
  initTelemetry();

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Sentry.ErrorBoundary fallback={<div className="loading-screen">Something went wrong. Please refresh.</div>}>
        <App />
      </Sentry.ErrorBoundary>
    </React.StrictMode>,
  );
}
