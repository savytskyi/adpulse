import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReportDiagnosticsSection } from './ReportDiagnosticsSection';
import type { ReportHourlyCell } from '../../lib/types';

const hourlyCell: ReportHourlyCell = {
  dayOfWeek: 1,
  dayLabel: 'Mon',
  hour: 9,
  rows: [],
  summary: {
    spend: 120,
    impressions: 2400,
    clicks: 120,
    ctr: 5,
    cpc: 1,
    conversions: 12,
    cpa: 10,
    revenue: 480,
    roas: 4,
  },
};

function renderDiagnostics(overrides: Partial<Parameters<typeof ReportDiagnosticsSection>[0]> = {}) {
  return render(
    <ReportDiagnosticsSection
      collapsed={false}
      declinersContent={<p>Spend spike on Retargeting</p>}
      filteredHourlyCells={[hourlyCell]}
      gainersContent={<p>Search ROAS improved</p>}
      headerAction={<button type="button">Collapse Diagnostics</button>}
      heatmapNarrative={{ title: 'Weekday mornings lead.', detail: 'Most spend concentrates before noon.' }}
      hourlySectionState="ready"
      hourlyTemporaryFailureMessage={null}
      hourlyUnexpectedDetail={null}
      hourlyUnsupportedMessage={null}
      rangeValidationMessage={null}
      reportCurrency="USD"
      rowSectionState="ready"
      {...overrides}
    />,
  );
}

describe('ReportDiagnosticsSection', () => {
  it('keeps expensive diagnostic visuals hidden while the section is collapsed', () => {
    renderDiagnostics({ collapsed: true });

    expect(screen.getByRole('heading', { name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse Diagnostics' })).toBeInTheDocument();
    expect(screen.queryByText('Day-of-week × hour heatmap')).not.toBeInTheDocument();
    expect(screen.queryByText('Search ROAS improved')).not.toBeInTheDocument();
  });

  it('shows honest unavailable states instead of stale heatmap and mover content', () => {
    renderDiagnostics({
      filteredHourlyCells: null,
      heatmapNarrative: null,
      hourlySectionState: 'temporary_failure',
      hourlyTemporaryFailureMessage: 'Meta hourly data timed out. Try again soon.',
      rowSectionState: 'unavailable',
    });

    expect(screen.getByText('Meta hourly data timed out. Try again soon.')).toBeInTheDocument();
    expect(screen.getByText('Hourly data is temporarily unavailable for the selected source right now.')).toBeInTheDocument();
    expect(screen.getByText('Diagnostics are unavailable for the selected date range right now.')).toBeInTheDocument();
    expect(screen.queryByText('Search ROAS improved')).not.toBeInTheDocument();
    expect(screen.queryByText('Spend spike on Retargeting')).not.toBeInTheDocument();
  });

  it('renders ready heatmap context and both mover lists when diagnostics are available', () => {
    renderDiagnostics();

    expect(screen.getByText('Weekday mornings lead.')).toBeInTheDocument();
    expect(screen.getByText(/Most spend concentrates before noon/)).toBeInTheDocument();
    expect(screen.getByText('Lower spend')).toBeInTheDocument();
    expect(screen.getByText('Higher spend')).toBeInTheDocument();
    expect(screen.getByText('Top gainers')).toBeInTheDocument();
    expect(screen.getByText('Search ROAS improved')).toBeInTheDocument();
    expect(screen.getByText('Top decliners')).toBeInTheDocument();
    expect(screen.getByText('Spend spike on Retargeting')).toBeInTheDocument();
  });

  it('renders the heatmap Monday-first with full hour labels and real cell titles', () => {
    renderDiagnostics();

    const heatmapCard = screen.getByRole('heading', { name: 'Day-of-week × hour heatmap' }).closest('article') as HTMLElement;
    const dayLabels = within(heatmapCard).getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/).map((node) => node.textContent);

    expect(dayLabels).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(within(heatmapCard).getByText('00')).toBeInTheDocument();
    expect(within(heatmapCard).getByText('23')).toBeInTheDocument();
    expect(within(heatmapCard).getByTitle('Mon 09:00 - Spend US$120')).toBeInTheDocument();
  });
});
