import { useEffect, useMemo, useRef, useState } from 'react';
import { PlatformIcon } from '../PlatformIcon';
import { getPlatformLabel, normalizeCampaignStatus } from '../../lib/reportTable';
import { getCampaignSelectionId } from '../../lib/reportsDashboard';
import type { CampaignRow } from '../../lib/types';

export function CampaignMultiSelect({
  rows,
  selectedIds,
  onChange,
}: {
  rows: CampaignRow[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const groups = useMemo(() => {
    const grouped = new Map<string, CampaignRow[]>();

    rows.forEach((row) => {
      grouped.set(row.platform, [...(grouped.get(row.platform) || []), row]);
    });

    return Array.from(grouped.entries()).map(([platform, groupedRows]) => ({
      platform,
      label: getPlatformLabel(platform),
      rows: groupedRows.sort((left, right) => right.spend - left.spend),
    }));
  }, [rows]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isOpen]);

  const rowIds = rows.map(getCampaignSelectionId);
  const label = selectedIds.length === 0
    ? 'Select campaigns'
    : selectedIds.length === rowIds.length
      ? 'All campaigns'
      : `${selectedIds.length} campaigns selected`;

  return (
    <div className="campaign-multi-select" ref={containerRef}>
      <button className="campaign-multi-select__trigger" onClick={() => setIsOpen((current) => !current)} type="button">
        <span>{label}</span>
      </button>
      {isOpen ? (
        <div className="campaign-multi-select__popover" onPointerDown={(event) => event.stopPropagation()}>
          <div className="campaign-multi-select__actions">
            <button onClick={() => onChange(rowIds)} type="button">Select all</button>
            <button onClick={() => onChange([])} type="button">Clear</button>
          </div>
          <div className="campaign-multi-select__groups">
            {groups.map((group) => (
              <section className="campaign-multi-select__group" key={group.platform}>
                <div className="campaign-multi-select__group-header">
                  <strong>{group.label}</strong>
                  <span className="muted-text">
                    {group.rows.filter((row) => selectedIds.includes(getCampaignSelectionId(row))).length}/{group.rows.length} selected
                  </span>
                </div>
                <div className="campaign-multi-select__group-items">
                  {group.rows.map((row) => {
                    const rowId = getCampaignSelectionId(row);
                    const statusTone = normalizeCampaignStatus(row.status);

                    return (
                      <label
                        className={[
                          'campaign-multi-select__option',
                          statusTone === 'paused' || statusTone === 'removed' ? 'campaign-multi-select__option--dimmed' : '',
                        ].filter(Boolean).join(' ')}
                        key={rowId}
                      >
                        <input
                          checked={selectedIds.includes(rowId)}
                          onChange={(event) => {
                            onChange(
                              event.target.checked
                                ? [...selectedIds, rowId]
                                : selectedIds.filter((selectedId) => selectedId !== rowId),
                            );
                          }}
                          type="checkbox"
                        />
                        <span className={`campaign-status__dot campaign-status__dot--${statusTone}`} />
                        <div className="campaign-multi-select__option-text">
                          <div className="campaign-multi-select__option-title">
                            <span className="platform-inline-label">
                              <PlatformIcon platform={row.platform} />
                              <span>{row.campaignName}</span>
                            </span>
                          </div>
                          <div className="campaign-multi-select__option-status">{getPlatformLabel(row.platform)} · {row.status}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
