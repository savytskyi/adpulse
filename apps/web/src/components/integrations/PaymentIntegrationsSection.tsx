import { LuCreditCard } from 'react-icons/lu';
import type { usePaymentIntegrationActions } from '../../hooks/usePaymentIntegrationActions';
import { getIntegrationTargetId } from '../../lib/integrationReconnectWarnings';
import { getAggregateConnectionStatus } from '../../lib/integrationsPage';
import type { PaymentConnectionStatus, PaymentProvider } from '../../lib/types';
import { AppleIapPaymentsPanel } from './AppleIapPaymentsPanel';
import { CollapsibleSection } from './CollapsibleIntegrationPanel';
import { GooglePlayPaymentsPanel } from './GooglePlayPaymentsPanel';
import { PaddlePaymentsPanel } from './PaddlePaymentsPanel';
import { ShopifyPaymentsPanel } from './ShopifyPaymentsPanel';
import { StripePaymentsPanel } from './StripePaymentsPanel';
import { WayForPayPaymentsPanel } from './WayForPayPaymentsPanel';

export function PaymentIntegrationsSection({ actions, activeProvider, error, focusedProvider, focusSignal, readOnly, readOnlyMessage, statuses }: {
  actions: ReturnType<typeof usePaymentIntegrationActions>;
  activeProvider: PaymentProvider | null;
  error: string | null;
  focusedProvider: string | null;
  focusSignal: string | null;
  readOnly: boolean;
  readOnlyMessage: string;
  statuses: PaymentConnectionStatus[];
}) {
  function cardProps(provider: PaymentProvider) {
    const isFocused = focusedProvider === provider;
    return {
      focusSignal: isFocused ? focusSignal : null,
      isFocused,
      isWorking: activeProvider === provider,
      readOnly,
      readOnlyMessage,
      status: statuses.find((status) => status.provider === provider) || null,
      targetId: getIntegrationTargetId('payment', provider),
    };
  }

  return (
    <CollapsibleSection
      defaultExpanded={Boolean(focusedProvider)}
      expandSignal={focusedProvider ? focusSignal : null}
      headingId="payment-integrations-heading"
      id="integration-section-payment"
      icon={<LuCreditCard />}
      status={error ? 'UNAVAILABLE' : getAggregateConnectionStatus(statuses.map((status) => status.status))}
      subtitle="Connect payment systems separately from ad platforms so AdPulse can track first-party revenue truth without mixing it into platform-reported conversion data."
      title="Financial integrations"
    >
      {error ? (
        <section className="panel-card integration-progress-card integration-progress-card--error" role="alert">
          <strong>Payment integration error</strong>
          <p>{error}</p>
        </section>
      ) : null}
      <div className="page-grid two-up integration-service-grid">
        <StripePaymentsPanel
          {...cardProps('stripe')}
          onConnect={actions.handleStripePaymentsConnect}
          onDisconnect={actions.handleStripePaymentsDisconnect}
          onSync={actions.handleStripePaymentsSync}
        />
        <AppleIapPaymentsPanel
          {...cardProps('apple_iap')}
          onConnect={actions.handleAppleIapPaymentsConnect}
          onDisconnect={actions.handleAppleIapPaymentsDisconnect}
        />
        <GooglePlayPaymentsPanel
          {...cardProps('google_play')}
          onConnect={actions.handleGooglePlayPaymentsConnect}
          onDisconnect={actions.handleGooglePlayPaymentsDisconnect}
        />
        <WayForPayPaymentsPanel
          {...cardProps('wayforpay')}
          onConnect={actions.handleWayForPayPaymentsConnect}
          onDisconnect={actions.handleWayForPayPaymentsDisconnect}
          onSync={actions.handleWayForPayPaymentsSync}
        />
        <ShopifyPaymentsPanel
          {...cardProps('shopify')}
          onConnect={actions.handleShopifyPaymentsConnect}
          onDisconnect={actions.handleShopifyPaymentsDisconnect}
          onSync={actions.handleShopifyPaymentsSync}
        />
        <PaddlePaymentsPanel
          {...cardProps('paddle')}
          onConnect={actions.handlePaddlePaymentsConnect}
          onDisconnect={actions.handlePaddlePaymentsDisconnect}
          onSync={actions.handlePaddlePaymentsSync}
        />
      </div>
    </CollapsibleSection>
  );
}
