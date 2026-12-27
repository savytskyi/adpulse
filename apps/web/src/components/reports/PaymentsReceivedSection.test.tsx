import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PaymentsReceivedSection } from './PaymentsReceivedSection';
import { appDataTypePalette } from '../../lib/dataTypePalette';
import { formatMoney } from '../../lib/formatters';
import type { PaymentBreakdownRow, PaymentReportPoint, PaymentSummary, PaymentsReportResponse } from '../../lib/types';

const baseSummary: PaymentSummary = {
  grossReceived: 120,
  refunds: 20,
  netReceived: 100,
  paymentCount: 3,
  uniquePayerCount: 2,
  refundCount: 1,
};

function makePaymentPoint(overrides: Partial<PaymentReportPoint> = {}): PaymentReportPoint {
  return {
    ...baseSummary,
    date: '2026-04-10',
    ...overrides,
  };
}

function makeBreakdownRow(label: string, overrides: Partial<PaymentBreakdownRow> = {}): PaymentBreakdownRow {
  return {
    ...baseSummary,
    label,
    sourceType: 'payment_system',
    ...overrides,
  };
}

function makePaymentsResponse(overrides: Partial<PaymentsReportResponse> = {}): PaymentsReportResponse {
  return {
    startDate: '2026-04-10',
    endDate: '2026-04-10',
    currency: 'USD',
    summary: baseSummary,
    points: [makePaymentPoint()],
    providerBreakdown: [],
    sourceBreakdown: [],
    insights: [],
    comparison: null,
    ...overrides,
  };
}

function renderPaymentsSection({
  paymentsReportResponse = makePaymentsResponse(),
  wayForPayTrendResponse = null,
}: {
  paymentsReportResponse?: PaymentsReportResponse;
  wayForPayTrendResponse?: PaymentsReportResponse | null;
} = {}) {
  return render(
    <PaymentsReceivedSection
      paymentsReportError={null}
      paymentsReportLoading={false}
      paymentsReportResponse={paymentsReportResponse}
      wayForPayTrendLoading={false}
      wayForPayTrendResponse={wayForPayTrendResponse}
    />,
  );
}

describe('PaymentsReceivedSection', () => {
  it('leaves unavailable dates as gaps in the payments chart', () => {
    const coverage = {
      state: 'unavailable', data: 'unavailable', configuredCount: 1, connectedCount: 1,
      measuredMovements: 0, excludedMovements: 0, uncoveredProviders: ['stripe'],
    } as const;
    const partial = { ...coverage, state: 'partial' as const, data: 'partial' as const, measuredMovements: 1, uncoveredProviders: ['stripe' as const] };
    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        startDate: '2026-04-10', endDate: '2026-04-12',
        points: [makePaymentPoint(), makePaymentPoint({ date: '2026-04-12' })],
        dayAvailability: [
          { date: '2026-04-10', availability: partial },
          { date: '2026-04-11', availability: { ...coverage, uncoveredProviders: ['stripe'] } },
          { date: '2026-04-12', availability: partial },
        ],
      }),
    });
    const chart = screen.getByRole('img', { name: 'Payments over time' });
    const netLine = chart.querySelector('.sales-payment-chart__line--net');
    expect(netLine?.getAttribute('d')?.match(/M /g)).toHaveLength(2);
    expect(netLine).not.toHaveAttribute('d', expect.stringContaining(' L '));
    expect(within(chart).getByText(/Cash measurement unavailable/)).toBeInTheDocument();
  });

  it('shows unique payer counts when payment analytics includes them', () => {
    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        providerBreakdown: [makeBreakdownRow('WayForPay', { sourceType: 'provider' })],
        sourceBreakdown: [makeBreakdownRow('card')],
        comparison: {
          startDate: '2026-04-09',
          endDate: '2026-04-09',
          summary: {
            grossReceived: 80,
            refunds: 0,
            netReceived: 80,
            paymentCount: 2,
            uniquePayerCount: 1,
            refundCount: 0,
          },
          deltas: {
            grossReceived: 50,
            netReceived: 25,
            paymentCount: 50,
            uniquePayerCount: 100,
          },
        },
      }),
      wayForPayTrendResponse: makePaymentsResponse({
        providerBreakdown: [makeBreakdownRow('WayForPay', { sourceType: 'provider' })],
      }),
    });

    expect(screen.getAllByText('Unique payers').length).toBeGreaterThan(0);
    expect(screen.getByText('WayForPay daily payer trend shows how many distinct people paid through WayForPay each day in the selected range.')).toBeInTheDocument();
    expect(screen.getAllByText('2').length).toBeGreaterThan(0);
  });

  it('shows a single source contribution empty state when breakdown rows have no contribution', () => {
    const zeroSummary: PaymentSummary = {
      grossReceived: 0,
      refunds: 0,
      netReceived: 0,
      paymentCount: 0,
      uniquePayerCount: 0,
      refundCount: 0,
    };

    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        summary: zeroSummary,
        points: [],
        providerBreakdown: [makeBreakdownRow('WayForPay', { ...zeroSummary, sourceType: 'provider' })],
        sourceBreakdown: [makeBreakdownRow('applePay', zeroSummary)],
      }),
    });

    expect(screen.getAllByText('No source contribution was recorded for this range yet.')).toHaveLength(1);
    expect(screen.getByText('No payment trend rows were recorded for this range yet.')).toBeInTheDocument();
  });

  it('updates payment and source contribution tooltips by hovered item', () => {
    const cardSource = makeBreakdownRow('Card checkout', {
      grossReceived: 160,
      refunds: 10,
      netReceived: 150,
      paymentCount: 3,
      uniquePayerCount: 3,
      refundCount: 1,
    });
    const payPalSource = makeBreakdownRow('PayPal checkout', {
      grossReceived: 40,
      refunds: 0,
      netReceived: 40,
      paymentCount: 1,
      uniquePayerCount: 1,
      refundCount: 0,
    });

    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        summary: {
          grossReceived: 200,
          refunds: 10,
          netReceived: 190,
          paymentCount: 4,
          uniquePayerCount: 4,
          refundCount: 1,
        },
        points: [
          makePaymentPoint({ date: '2026-04-10', grossReceived: 120, refunds: 10, netReceived: 110, paymentCount: 2, uniquePayerCount: 2, refundCount: 1 }),
          makePaymentPoint({ date: '2026-04-11', grossReceived: 80, refunds: 0, netReceived: 80, paymentCount: 2, uniquePayerCount: 2, refundCount: 0 }),
        ],
        sourceBreakdown: [cardSource, payPalSource],
        sourceContributionPoints: [
          { ...cardSource, date: '2026-04-10', grossReceived: 120, refunds: 10, netReceived: 110, paymentCount: 2, uniquePayerCount: 2, refundCount: 1 },
          { ...payPalSource, date: '2026-04-10', grossReceived: 0, refunds: 0, netReceived: 0, paymentCount: 0, uniquePayerCount: 0, refundCount: 0 },
          { ...cardSource, date: '2026-04-11', grossReceived: 40, refunds: 0, netReceived: 40, paymentCount: 1, uniquePayerCount: 1, refundCount: 0 },
          { ...payPalSource, date: '2026-04-11', grossReceived: 40, refunds: 0, netReceived: 40, paymentCount: 1, uniquePayerCount: 1, refundCount: 0 },
        ],
      }),
    });

    fireEvent.mouseEnter(screen.getByLabelText('Inspect 10 Apr payments'));
    expect(screen.queryByText('Daily payment totals')).not.toBeInTheDocument();
    const paymentTooltip = document.querySelector('.sales-payment-tooltip') as HTMLElement;
    expect(within(paymentTooltip).getByText('Gross received')).toBeInTheDocument();
    expect(within(paymentTooltip).getByText(formatMoney(120, 'USD'))).toBeInTheDocument();
    expect(document.querySelector('.sales-payment-chart__bar--refunds')).toBeInTheDocument();
    expect(document.querySelector('.sales-payment-chart__line--refunds')).not.toBeInTheDocument();
    expect(document.querySelector('.sales-payment-chart__point--refunds')).not.toBeInTheDocument();
    const paymentTooltipSwatches = Array.from(paymentTooltip.querySelectorAll<HTMLElement>('.trend-chart-tooltip__swatch'));
    expect(paymentTooltipSwatches.slice(0, 4).map((swatch) => swatch.style.getPropertyValue('--trend-tooltip-color'))).toEqual([
      appDataTypePalette.adSpend.base,
      appDataTypePalette.audience.strong,
      '#990f3d',
      appDataTypePalette.sales.base,
    ]);
    const sourceRefundBar = document.querySelector('.sales-source-bar-chart__bar--refund');
    expect(sourceRefundBar).toBeInTheDocument();
    expect(Number(sourceRefundBar?.getAttribute('height'))).toBeGreaterThan(0);
    expect(document.querySelector('.sales-source-bar-chart__axis-label')).not.toBeInTheDocument();
    expect(document.querySelector('.sales-source-bar-chart__y-tick')).toBeInTheDocument();
    expect(document.querySelectorAll('.sales-source-bar-chart__y-tick')).toHaveLength(3);
    expect(document.querySelector('.sales-source-bar-chart__x-label')).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByLabelText('Inspect PayPal checkout source contribution'));
    const sourceTooltip = document.querySelector('.sales-contribution-tooltip') as HTMLElement;
    expect(within(sourceTooltip).getByText('PayPal checkout')).toBeInTheDocument();
    expect(within(sourceTooltip).getAllByText(formatMoney(40, 'USD')).length).toBeGreaterThan(0);
  });

  it('uses the signed report total for source shares and shows undefined shares for a zero total', () => {
    const sourceBreakdown = [
      makeBreakdownRow('Store', { grossReceived: 100, refunds: 0, netReceived: 100 }),
      makeBreakdownRow('Other sources', { grossReceived: 0, refunds: 25, netReceived: -25, paymentCount: 0, refundCount: 1 }),
    ];
    const report = makePaymentsResponse({ sourceBreakdown });
    const first = renderPaymentsSection({ paymentsReportResponse: {
      ...report, summary: { ...report.summary!, grossReceived: 100, refunds: 25, netReceived: 75 }, omittedSourceCount: 1,
    } });
    fireEvent.mouseEnter(screen.getByLabelText('Inspect Other sources source contribution'));
    let tooltip = document.querySelector('.sales-contribution-tooltip') as HTMLElement;
    expect(within(tooltip).getByText('-33.3%')).toBeInTheDocument();
    expect(screen.getByText('1 source grouped under Other sources.')).toBeInTheDocument();
    first.unmount();

    renderPaymentsSection({ paymentsReportResponse: {
      ...report, summary: { ...report.summary!, grossReceived: 25, refunds: 25, netReceived: 0 },
      sourceBreakdown: [{ ...sourceBreakdown[0], grossReceived: 25, netReceived: 25 }, sourceBreakdown[1]],
    } });
    fireEvent.mouseEnter(screen.getByLabelText('Inspect Other sources source contribution'));
    tooltip = document.querySelector('.sales-contribution-tooltip') as HTMLElement;
    expect(within(tooltip).getByText('n/a')).toBeInTheDocument();
  });

  it('shows payment providers as a doughnut chart with an interactive tooltip', () => {
    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        providerBreakdown: [
          makeBreakdownRow('WayForPay', { grossReceived: 160, refunds: 10, netReceived: 150, paymentCount: 3, uniquePayerCount: 3, refundCount: 1, sourceType: 'provider' }),
          makeBreakdownRow('Stripe', { grossReceived: 50, refunds: 0, netReceived: 50, paymentCount: 1, uniquePayerCount: 1, refundCount: 0, sourceType: 'provider' }),
          makeBreakdownRow('Paddle', { grossReceived: 0, refunds: 25, netReceived: -25, paymentCount: 0, uniquePayerCount: 0, refundCount: 1, sourceType: 'provider' }),
        ],
        sourceBreakdown: [makeBreakdownRow('Card checkout')],
      }),
    });

    expect(screen.getByRole('img', { name: 'Payment providers' })).toBeInTheDocument();
    expect(document.querySelector('.sales-provider-doughnut__refund-segment')).toBeInTheDocument();
    expect(document.querySelector('.sales-provider-doughnut-legend')).not.toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByLabelText('Paddle provider refunds'));
    const refundProviderTooltip = document.querySelector('.sales-provider-tooltip') as HTMLElement;
    expect(within(refundProviderTooltip).getByText('Paddle')).toBeInTheDocument();
    expect(within(refundProviderTooltip).getByText('Refunds')).toBeInTheDocument();
    expect(within(refundProviderTooltip).getByText(formatMoney(25, 'USD'))).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByLabelText('Stripe provider gross receipts'));
    const providerTooltip = document.querySelector('.sales-provider-tooltip') as HTMLElement;
    expect(within(providerTooltip).getByText('Stripe')).toBeInTheDocument();
    expect(within(providerTooltip).getAllByText(formatMoney(50, 'USD')).length).toBeGreaterThan(0);
  });

  it('keeps long real source labels available while contribution rows stay overflow-safe', () => {
    const longSourceLabels = [
      'Brightline Apps LinkedIn Ads Lead Magnet to facebook page',
      'Harbor Commerce LinkedIn Ads Retargeting to instagram',
      'Harbor Commerce Reddit Ads Launch to facebook page',
      'Forge SaaS Google Ads Community Growth to instagram',
    ];
    const sourceRows = longSourceLabels.map((label, index) => makeBreakdownRow(label, {
      grossReceived: 400 - index * 50,
      refunds: 0,
      netReceived: 400 - index * 50,
      paymentCount: 4 - index,
      uniquePayerCount: 4 - index,
      refundCount: 0,
      sourceType: index % 2 === 0 ? 'facebook_page' : 'instagram',
    }));

    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        summary: {
          grossReceived: 1300,
          refunds: 0,
          netReceived: 1300,
          paymentCount: 10,
          uniquePayerCount: 10,
          refundCount: 0,
        },
        points: [
          makePaymentPoint({ date: '2026-04-26', grossReceived: 450, refunds: 0, netReceived: 450, paymentCount: 3, uniquePayerCount: 3, refundCount: 0 }),
          makePaymentPoint({ date: '2026-04-27', grossReceived: 430, refunds: 0, netReceived: 430, paymentCount: 4, uniquePayerCount: 4, refundCount: 0 }),
          makePaymentPoint({ date: '2026-04-28', grossReceived: 420, refunds: 0, netReceived: 420, paymentCount: 3, uniquePayerCount: 3, refundCount: 0 }),
        ],
        sourceBreakdown: sourceRows,
        providerBreakdown: [makeBreakdownRow('Stripe', {
          grossReceived: 1300,
          refunds: 0,
          netReceived: 1300,
          paymentCount: 10,
          uniquePayerCount: 10,
          refundCount: 0,
          sourceType: 'provider',
        })],
      }),
    });

    expect(screen.getByRole('img', { name: 'Source contribution' })).toHaveClass('sales-source-bar-chart');
    expect(screen.getByRole('img', { name: 'Payment providers' })).toBeInTheDocument();
    for (const label of longSourceLabels) {
      expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByLabelText(`Inspect ${label} source contribution`)).toBeInTheDocument();
      expect(screen.getAllByTitle(label)).toHaveLength(1);
    }
    expect(screen.getAllByText('Stripe').length).toBeGreaterThanOrEqual(1);
  });

  it('falls back to provider contribution when source rows have no net received value', () => {
    const zeroSummary: PaymentSummary = {
      grossReceived: 0,
      refunds: 0,
      netReceived: 0,
      paymentCount: 0,
      uniquePayerCount: 0,
      refundCount: 0,
    };

    renderPaymentsSection({
      paymentsReportResponse: makePaymentsResponse({
        summary: {
          grossReceived: 100,
          refunds: 0,
          netReceived: 100,
          paymentCount: 1,
          uniquePayerCount: 1,
          refundCount: 0,
        },
        sourceBreakdown: [makeBreakdownRow('Zero source contribution', zeroSummary)],
        providerBreakdown: [makeBreakdownRow('Stripe', {
          grossReceived: 100,
          refunds: 0,
          netReceived: 100,
          paymentCount: 1,
          uniquePayerCount: 1,
          refundCount: 0,
          sourceType: 'provider',
        })],
      }),
    });

    expect(screen.getByRole('img', { name: 'Source contribution' })).toBeInTheDocument();
    expect(screen.getAllByText('Stripe').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('Zero source contribution')).not.toBeInTheDocument();
  });
});
