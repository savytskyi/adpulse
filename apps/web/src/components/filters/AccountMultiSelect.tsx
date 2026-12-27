import { useEffect, useMemo, useRef, useState } from 'react';
import { PlatformIcon } from '../PlatformIcon';
import { getPlatformLabel } from '../../lib/reportTable';

export type AccountMultiSelectOption = {
  id: string;
  label: string;
  platform: string;
  description?: string;
};

export function AccountMultiSelect({
  disabled,
  emptyLabel,
  emptySelectionMode = 'none',
  itemLabelPlural,
  itemLabelSingular,
  label,
  onChange,
  options,
  selectedIds,
}: {
  disabled?: boolean;
  emptyLabel?: string;
  emptySelectionMode?: 'all' | 'none';
  itemLabelPlural?: string;
  itemLabelSingular?: string;
  label?: string;
  onChange: (ids: string[]) => void;
  options: AccountMultiSelectOption[];
  selectedIds: string[];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const groups = useMemo(() => {
    const grouped = new Map<string, AccountMultiSelectOption[]>();

    options
      .slice()
      .sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }))
      .forEach((option) => {
        grouped.set(option.platform, [...(grouped.get(option.platform) || []), option]);
      });

    return Array.from(grouped.entries())
      .sort(([leftPlatform], [rightPlatform]) => getPlatformLabel(leftPlatform).localeCompare(getPlatformLabel(rightPlatform)))
      .map(([platform, groupedOptions]) => ({
        platform,
        label: getPlatformLabel(platform),
        options: groupedOptions,
      }));
  }, [options]);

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

  const optionIds = options.map((option) => option.id);
  const optionIdSet = new Set(optionIds);
  const availableSelectedIds = selectedIds.filter((selectedId) => optionIdSet.has(selectedId));
  const treatsEmptyAsAll = emptySelectionMode === 'all' && selectedIds.length === 0 && optionIds.length > 0;
  const visibleSelectedIds = treatsEmptyAsAll ? optionIds : availableSelectedIds;
  const visibleSelectedIdSet = new Set(visibleSelectedIds);
  const singularLabel = itemLabelSingular || 'account';
  const pluralLabel = itemLabelPlural || 'accounts';
  const triggerLabel = options.length === 0
    ? disabled ? `Loading ${pluralLabel}...` : `No ${pluralLabel} available`
    : treatsEmptyAsAll
      ? emptyLabel || `All ${pluralLabel}`
    : visibleSelectedIds.length === 0
      ? emptyLabel || `No ${pluralLabel} selected`
      : visibleSelectedIds.length === optionIds.length
        ? `All ${pluralLabel}`
        : `${visibleSelectedIds.length} ${visibleSelectedIds.length === 1 ? singularLabel : pluralLabel} selected`;

  function emitSelection(nextIds: string[]) {
    onChange(emptySelectionMode === 'all' && nextIds.length === optionIds.length ? [] : nextIds);
  }

  return (
    <div className="account-multi-select" ref={containerRef}>
      <button
        aria-label={label ? `${label}: ${triggerLabel}` : undefined}
        className="campaign-multi-select__trigger"
        disabled={disabled}
        onClick={() => setIsOpen((current) => !current)}
        type="button"
      >
        <span>{triggerLabel}</span>
      </button>
      {isOpen ? (
        <div className="campaign-multi-select__popover account-multi-select__popover" onPointerDown={(event) => event.stopPropagation()}>
          <div className="campaign-multi-select__actions">
            <button disabled={optionIds.length === 0} onClick={() => emitSelection(optionIds)} type="button">Select all</button>
            <button onClick={() => onChange([])} type="button">{emptySelectionMode === 'all' ? 'Clear filters' : 'Clear'}</button>
          </div>
          <div className="campaign-multi-select__groups">
            {groups.map((group) => (
              <section className="campaign-multi-select__group" key={group.platform}>
                <div className="campaign-multi-select__group-header">
                  <strong>{group.label}</strong>
                  <span className="muted-text">
                    {group.options.filter((option) => visibleSelectedIdSet.has(option.id)).length}/{group.options.length} selected
                  </span>
                </div>
                <div className="campaign-multi-select__group-items account-multi-select__group-items">
                  {group.options.map((option) => (
                    <label className="account-multi-select__option" key={option.id}>
                      <input
                        checked={visibleSelectedIdSet.has(option.id)}
                        onChange={(event) => {
                          emitSelection(
                            event.target.checked
                              ? Array.from(new Set([...visibleSelectedIds, option.id]))
                              : visibleSelectedIds.filter((selectedId) => selectedId !== option.id),
                          );
                        }}
                        type="checkbox"
                      />
                      <div className="account-multi-select__option-text">
                        <div className="account-multi-select__option-title">
                          <span className="platform-inline-label">
                            <PlatformIcon platform={option.platform} />
                            <span>{option.label}</span>
                          </span>
                        </div>
                        {option.description ? <div className="account-multi-select__option-description">{option.description}</div> : null}
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
