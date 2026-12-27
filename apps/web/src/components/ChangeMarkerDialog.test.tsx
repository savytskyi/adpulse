import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChangeMarkerDialog, type ChangeMarkerFormState } from './ChangeMarkerDialog';
import type { ChangeMarker } from '../lib/types';

const markerFormState: ChangeMarkerFormState = {
  accountSelection: '',
  campaignId: '',
  category: '',
  date: '2026-05-14',
  note: '',
  scope: 'global',
  type: 'other',
};

function createMarker(overrides: Partial<ChangeMarker> = {}): ChangeMarker {
  return {
    id: 'marker-1',
    accountId: null,
    platform: null,
    campaignId: null,
    subcampaignId: null,
    date: '2026-05-14',
    type: 'other',
    typeLabel: 'Other',
    category: 'lifestyle',
    note: 'Italy Trip: back home',
    createdAt: '2026-05-14T12:00:00.000Z',
    updatedAt: '2026-05-14T12:00:00.000Z',
    evaluation: {
      markerId: 'marker-1',
      status: 'too_early',
      summary: 'Too early to judge. Needs ~2 more full reporting days.',
      action: 'Wait for more post-change reporting days before calling this one.',
      baselineSummary: null,
      readinessSummary: 'Too early to judge. Needs ~2 more full reporting days.',
      readiness: {
        readiness: 'needs_more_active_days',
        estimatedReadyInDays: 3,
        needed: { activeDays: 3 },
        explanation: 'Needs 3 more full reporting days before this change can be judged.',
      },
      beforeMetrics: null,
      afterMetrics: null,
      platformCoverage: [],
      windowDays: null,
      beforeDays: null,
      afterDays: null,
      usesPartialData: false,
      overlappingMarkerCount: 0,
      confidence: 0.24,
    },
    ...overrides,
  };
}

function renderDialog(activeMarker: ChangeMarker) {
  return render(
    <ChangeMarkerDialog
      accountOptions={[]}
      activeMarker={activeMarker}
      editingMarker={false}
      endDate="2026-05-28"
      isOpen
      markerActionError={null}
      markerActionLoading="idle"
      markerActionMessage={null}
      markerFormState={markerFormState}
      onClose={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onFormStateChange={vi.fn()}
      onSave={vi.fn()}
      onSelectMarker={vi.fn()}
      selectedMarkerPeers={[activeMarker]}
      startDate="2026-05-01"
    />,
  );
}

describe('ChangeMarkerDialog', () => {
  it('does not repeat readiness guidance for too-early changes', () => {
    renderDialog(createMarker());

    expect(screen.getByText('Too early to judge. Needs ~2 more full reporting days.')).toBeInTheDocument();
    expect(screen.queryByText('Needs 3 more full reporting days before this change can be judged.')).not.toBeInTheDocument();
  });
});
