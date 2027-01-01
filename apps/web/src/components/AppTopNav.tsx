import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { IconType } from 'react-icons';
import { LuMenu, LuMonitor, LuMoon, LuPlus, LuSun, LuX } from 'react-icons/lu';
import { Link, useLocation } from 'react-router-dom';
import { AccountMultiSelect, type AccountMultiSelectOption } from './filters/AccountMultiSelect';
import { DateRangePicker } from './filters/DateRangePicker';
import type { TopNavActionControl, TopNavAudienceCalculationControl, TopNavDateRangeControl, TopNavReportAccountFilterControl, TopNavReportFilterOption } from '../context/TopNavContext';
import { useThemePreference } from '../hooks/useThemePreference';
import type { AudienceCalculationMode } from '../services/reports/funnelImpactModels';
import type { ThemePreference } from '../lib/theme';
import type { FrontendUser, WorkspaceSummary } from '../lib/types';
import { webExtension } from '../webExtension';

const navItems = [
  { label: 'Insights', to: '/app/insights' },
  { label: 'Reports', to: '/app/reports' },
  { label: 'Audience', to: '/app/audience' },
  { label: 'Conversations', to: '/app/conversations' },
  { label: 'Pages', to: '/app/pages' },
];


const NEW_WORKSPACE_SELECT_VALUE = '__new_workspace__';

const themeItems: Array<{ icon: IconType; label: string; value: ThemePreference }> = [
  { icon: LuSun, label: 'Light', value: 'light' },
  { icon: LuMoon, label: 'Dark', value: 'dark' },
  { icon: LuMonitor, label: 'System', value: 'system' },
];

const accountMenuFocusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getAccountMenuFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(accountMenuFocusableSelector))
    .filter((element) => element.tabIndex >= 0 && element.getAttribute('aria-hidden') !== 'true');
}

function isActiveNavItem(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`);
}

const audienceBasisOptions: Array<{ label: string; value: AudienceCalculationMode }> = [
  { label: 'All new follows', value: 'new_audience' },
  { label: 'Net-positive follows', value: 'net_growth' },
];

function AudienceBasisSwitch({ control }: { control: TopNavAudienceCalculationControl }) {
  return (
    <fieldset aria-label="Audience follow basis" className="adpulse-audience-basis-switch">
      <legend>Audience basis</legend>
      <div>
        {audienceBasisOptions.map((option) => (
          <label className={control.value === option.value ? 'is-active' : ''} key={option.value}>
            <input
              checked={control.value === option.value}
              disabled={control.disabled}
              name={`audience-basis-${control.id}`}
              onChange={() => control.onChange(option.value)}
              type="radio"
              value={option.value}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function getOptionLabel(options: TopNavReportFilterOption[], value: string, fallback: string) {
  return options.find((option) => option.value === value)?.label || fallback;
}

function getUniqueValues(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function getSelectionState(options: TopNavReportFilterOption[], values: string[]) {
  const optionValueSet = new Set(options.map((option) => option.value));
  const selectedValues = getUniqueValues(values);
  const retainedSelectedValues = optionValueSet.size === 0
    ? selectedValues
    : selectedValues.filter((value) => optionValueSet.has(value));

  return {
    selectedCount: retainedSelectedValues.length,
    selectedValues: retainedSelectedValues,
    totalCount: optionValueSet.size,
  };
}

function formatSelectedOptionSummary(options: TopNavReportFilterOption[], values: string[], fallback: string) {
  const { selectedCount, selectedValues, totalCount } = getSelectionState(options, values);

  if (selectedCount === 0 || (totalCount > 0 && selectedCount >= totalCount)) {
    return fallback;
  }

  return selectedCount === 1
    ? getOptionLabel(options, selectedValues[0]!, fallback)
    : `${selectedCount} selected`;
}

function formatReportScopeBadgeSegment(label: string, options: TopNavReportFilterOption[], values: string[]) {
  const { selectedCount, totalCount } = getSelectionState(options, values);
  const isScoped = selectedCount > 0 && (totalCount === 0 || selectedCount < totalCount);
  const value = isScoped
    ? totalCount > 0 ? `${selectedCount}/${totalCount}` : `${selectedCount} selected`
    : 'All';

  return {
    isScoped,
    text: `${label}: ${value}`,
  };
}

function buildReportScopeBadgeText(control?: TopNavReportAccountFilterControl | null) {
  if (!control) {
    return null;
  }

  const adAccountScopeValues = control.adAccountScopeValues ?? control.adAccountValues;
  const audienceSourceScopeValues = control.audienceSourceScopeValues ?? control.audienceSourceValues;
  const segments = [
    formatReportScopeBadgeSegment('Ads', control.adAccountOptions, adAccountScopeValues),
    formatReportScopeBadgeSegment('Aud', control.audienceSourceOptions, audienceSourceScopeValues),
    formatReportScopeBadgeSegment('Pmnt', control.paymentProviderOptions, control.paymentProviderValues),
  ];

  return segments.some((segment) => segment.isScoped)
    ? segments.map((segment) => segment.text).join(', ')
    : null;
}

function buildReportScopeSummary(control?: TopNavReportAccountFilterControl | null) {
  if (!control) {
    return 'Profile';
  }

  const adAccountScopeValues = control.adAccountScopeValues ?? control.adAccountValues;
  const audienceSourceScopeValues = control.audienceSourceScopeValues ?? control.audienceSourceValues;
  if (adAccountScopeValues.length === 0 && audienceSourceScopeValues.length === 0 && control.paymentProviderValues.length === 0) {
    return 'All accounts';
  }

  return [
    `Ads: ${formatSelectedOptionSummary(control.adAccountOptions, adAccountScopeValues, 'All')}`,
    `Aud: ${formatSelectedOptionSummary(control.audienceSourceOptions, audienceSourceScopeValues, 'All')}`,
    `Pmnt: ${formatSelectedOptionSummary(control.paymentProviderOptions, control.paymentProviderValues, 'All')}`,
  ].join(', ');
}

function normalizeWorkspaceName(name: string) {
  return name.trim().toLowerCase();
}

function buildWorkspaceOptionLabel(workspace: WorkspaceSummary, duplicateNameSet: Set<string>) {
  const isDuplicateName = duplicateNameSet.has(normalizeWorkspaceName(workspace.name));
  const ownerLabel = workspace.role === 'OWNER'
    ? 'owned by you'
    : workspace.ownerEmail || workspace.ownerName || 'guest access';
  const disambiguatedName = isDuplicateName ? `${workspace.name} - ${ownerLabel}` : workspace.name;

  return `${disambiguatedName}${workspace.canWrite ? '' : ' (read-only)'}`;
}

function buildWorkspaceOptionLabels(workspaces: WorkspaceSummary[]) {
  const workspaceNameCounts = new Map<string, number>();
  workspaces.forEach((workspace) => {
    const key = normalizeWorkspaceName(workspace.name);
    workspaceNameCounts.set(key, (workspaceNameCounts.get(key) || 0) + 1);
  });
  const duplicateNameSet = new Set(Array.from(workspaceNameCounts.entries()).filter(([, count]) => count > 1).map(([name]) => name));

  const labels = new Map<string, string>();
  const labelCounts = new Map<string, number>();
  workspaces.forEach((workspace) => {
    const label = buildWorkspaceOptionLabel(workspace, duplicateNameSet);
    labels.set(workspace.id, label);
    labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
  });

  return new Map(workspaces.map((workspace) => {
    const label = labels.get(workspace.id) || workspace.name;
    return [workspace.id, labelCounts.get(label)! > 1 ? `${label} - ${workspace.id}` : label];
  }));
}

function toAccountMultiSelectOptions(options: TopNavReportFilterOption[]): AccountMultiSelectOption[] {
  return options.map((option) => ({
    description: option.description,
    id: option.value,
    label: option.label,
    platform: option.groupValue || option.groupLabel || 'accounts',
  }));
}

function ReportFilterMultiSelect({
  allLabel,
  disabled,
  itemLabelPlural,
  itemLabelSingular,
  label,
  onChange,
  options,
  values,
}: {
  allLabel: string;
  disabled?: boolean;
  itemLabelPlural: string;
  itemLabelSingular: string;
  label: string;
  onChange: (values: string[]) => void;
  options: TopNavReportFilterOption[];
  values: string[];
}) {
  const multiSelectOptions = useMemo(() => toAccountMultiSelectOptions(options), [options]);

  return (
    <div className="adpulse-account-filter-select">
      <span>{label}</span>
      <AccountMultiSelect
        disabled={disabled}
        emptyLabel={allLabel}
        emptySelectionMode="all"
        itemLabelPlural={itemLabelPlural}
        itemLabelSingular={itemLabelSingular}
        label={label}
        onChange={onChange}
        options={multiSelectOptions}
        selectedIds={values}
      />
    </div>
  );
}

/** The first letters of the first and the last word. Spread, because a letter can take two code units. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const shown = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return shown.map((word) => [...word][0] ?? '').join('').toUpperCase();
}

export function AppTopNav({
  actionControl,
  actions,
  audienceCalculationControl,
  dateRangeControl,
  onWorkspaceCreate,
  onWorkspaceRefresh,
  onWorkspaceChange,
  reportAccountFilterControl,
  selectedWorkspace,
  user,
  workspaceError,
  workspaces,
  workspacesLoading,
}: {
  actionControl?: TopNavActionControl | null;
  actions?: ReactNode;
  audienceCalculationControl?: TopNavAudienceCalculationControl | null;
  dateRangeControl?: TopNavDateRangeControl | null;
  onWorkspaceCreate?: (name: string) => Promise<void>;
  onWorkspaceRefresh?: () => Promise<void>;
  onWorkspaceChange?: (workspaceId: string) => void;
  reportAccountFilterControl?: TopNavReportAccountFilterControl | null;
  selectedWorkspace?: WorkspaceSummary | null;
  user?: FrontendUser | null;
  workspaceError?: string | null;
  workspaces?: WorkspaceSummary[];
  workspacesLoading?: boolean;
}) {
  const { pathname } = useLocation();
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isNewWorkspaceSelected, setIsNewWorkspaceSelected] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [workspaceCreateError, setWorkspaceCreateError] = useState<string | null>(null);
  const [workspaceCreateSaving, setWorkspaceCreateSaving] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const accountMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const accountMenuPanelRef = useRef<HTMLDivElement | null>(null);
  const newWorkspaceInputRef = useRef<HTMLInputElement | null>(null);
  const wasAccountMenuOpenRef = useRef(false);
  const shouldReturnAccountMenuFocusRef = useRef(false);
  const { preference: themePreference, resolvedTheme, setThemePreference } = useThemePreference();
  const userName = user?.name?.trim() || user?.email || 'Account';
  const userEmail = user?.email?.trim() || null;
  // Drawn here. A picture service would learn who signs in.
  const userInitials = initialsOf(user?.name?.trim() || user?.email?.split('@')[0] || 'Account');
  const userPhotoUrl = user?.profilePhotoUrl?.trim() || null;
  const accountScopeSummary = buildReportScopeSummary(reportAccountFilterControl);
  const accountScopeBadgeText = buildReportScopeBadgeText(reportAccountFilterControl);
  const workspaceName = selectedWorkspace?.name || (workspacesLoading ? 'Loading workspace...' : 'Select workspace');
  const workspaceOptionLabels = useMemo(() => buildWorkspaceOptionLabels(workspaces || []), [workspaces]);
  const canCreateWorkspace = Boolean(onWorkspaceCreate);
  const workspaceSelectValue = canCreateWorkspace && isNewWorkspaceSelected ? NEW_WORKSPACE_SELECT_VALUE : selectedWorkspace?.id || '';

  useEffect(() => {
    shouldReturnAccountMenuFocusRef.current = false;
    setIsAccountMenuOpen(false);
  }, [pathname]);

  const workspaceCreatePending = useRef(false);

  async function handleWorkspaceCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newWorkspaceName.trim();
    if (!name || workspaceCreatePending.current || !onWorkspaceCreate) {
      return;
    }

    workspaceCreatePending.current = true;
    setWorkspaceCreateSaving(true);
    setWorkspaceCreateError(null);

    try {
      await onWorkspaceCreate(name);
      setIsNewWorkspaceSelected(false);
      setNewWorkspaceName('');
    } catch (error) {
      setWorkspaceCreateError(error instanceof Error ? error.message : 'Unable to create workspace');
    } finally {
      workspaceCreatePending.current = false;
      setWorkspaceCreateSaving(false);
    }
  }

  function handleWorkspaceSelect(workspaceId: string) {
    if (workspaceId === NEW_WORKSPACE_SELECT_VALUE) {
      setIsNewWorkspaceSelected(true);
      setWorkspaceCreateError(null);
      return;
    }

    setIsNewWorkspaceSelected(false);
    setNewWorkspaceName('');
    setWorkspaceCreateError(null);
    onWorkspaceChange?.(workspaceId);
  }

  useEffect(() => {
    if (isNewWorkspaceSelected) {
      newWorkspaceInputRef.current?.focus();
    }
  }, [isNewWorkspaceSelected]);

  useEffect(() => {
    if (wasAccountMenuOpenRef.current && !isAccountMenuOpen && shouldReturnAccountMenuFocusRef.current) {
      accountMenuButtonRef.current?.focus();
      shouldReturnAccountMenuFocusRef.current = false;
    }

    wasAccountMenuOpenRef.current = isAccountMenuOpen;
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (!isAccountMenuOpen) {
      return;
    }

    const accountMenuPanel = accountMenuPanelRef.current;
    const initialFocusTarget = accountMenuPanel
      ? getAccountMenuFocusableElements(accountMenuPanel)[0] || accountMenuPanel
      : null;

    initialFocusTarget?.focus();

    function handlePointerDown(event: PointerEvent) {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        shouldReturnAccountMenuFocusRef.current = false;
        setIsAccountMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      // A native dialog opened by a workspace change takes focus over this menu.
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        shouldReturnAccountMenuFocusRef.current = true;
        setIsAccountMenuOpen(false);
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const panel = accountMenuPanelRef.current;
      if (!panel) {
        return;
      }

      const focusableElements = getAccountMenuFocusableElements(panel);
      if (focusableElements.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const firstFocusableElement = focusableElements[0]!;
      const lastFocusableElement = focusableElements[focusableElements.length - 1]!;
      const activeElement = document.activeElement;
      const isFocusInsidePanel = activeElement ? panel.contains(activeElement) : false;

      if (event.shiftKey) {
        if (!isFocusInsidePanel || activeElement === firstFocusableElement) {
          event.preventDefault();
          lastFocusableElement.focus();
        }
        return;
      }

      if (!isFocusInsidePanel || activeElement === lastFocusableElement) {
        event.preventDefault();
        firstFocusableElement.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAccountMenuOpen]);

  return (
    <header className="adpulse-top-nav">
      <div className="adpulse-top-nav__left">
        <Link aria-label="AdPulse" className="adpulse-brand" to="/app/insights">
          <span aria-hidden="true" className="adpulse-brand__mark">A</span>
          <span className="adpulse-brand__name">AdPulse</span>
        </Link>
        <nav aria-label="Primary" className="adpulse-top-nav__links">
          {navItems.map((item) => (
            <Link
              className={`adpulse-top-nav__link${isActiveNavItem(pathname, item.to) ? ' is-active' : ''}`}
              key={item.to}
              to={item.to}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="adpulse-top-nav__actions">
        {actions}
        {actionControl ? (
          <button
            aria-label={actionControl.label}
            className="secondary-button adpulse-top-nav__secondary-action"
            disabled={actionControl.disabled}
            onClick={actionControl.onClick}
            title={actionControl.label}
            type="button"
          >
            <LuPlus aria-hidden="true" className="adpulse-top-nav__action-icon" focusable="false" />
            <span className="adpulse-top-nav__action-label">{actionControl.label}</span>
          </button>
        ) : null}
        {dateRangeControl ? (
          <DateRangePicker
            disabled={dateRangeControl.disabled}
            label={dateRangeControl.label || 'Global date range'}
            onApply={dateRangeControl.onApply}
            timezone={dateRangeControl.timezone}
            value={dateRangeControl.value}
          />
        ) : null}
        <div className="adpulse-user-menu" ref={accountMenuRef}>
          <button
            aria-expanded={isAccountMenuOpen}
            aria-haspopup="dialog"
            aria-label="Open account menu"
            className="adpulse-user-chip"
            onClick={() => setIsAccountMenuOpen((current) => {
              shouldReturnAccountMenuFocusRef.current = current;
              return !current;
            })}
            ref={accountMenuButtonRef}
            title={userEmail || userName}
            type="button"
          >
            {userPhotoUrl ? (
              <img alt="" aria-hidden="true" className="adpulse-user-chip__avatar" src={userPhotoUrl} />
            ) : (
              <span aria-hidden="true" className="adpulse-user-chip__avatar">{userInitials}</span>
            )}
            <span className="adpulse-user-chip__copy">
              <strong>{userName}</strong>
              <span className="adpulse-user-chip__subtitle">
                <span className="adpulse-user-chip__workspace">{workspaceName}</span>
                {accountScopeBadgeText ? <span className="adpulse-user-chip__scope-badge" title={accountScopeBadgeText}>{accountScopeBadgeText}</span> : null}
              </span>
            </span>
            <LuMenu aria-hidden="true" className="adpulse-user-chip__menu-icon" focusable="false" />
          </button>
          {isAccountMenuOpen ? (
            <div aria-label="Account menu" aria-modal="true" className="adpulse-user-menu__panel" ref={accountMenuPanelRef} role="dialog" tabIndex={-1}>
              <div className="adpulse-user-menu__header">
                <div>
                  <strong>{userName}</strong>
                  {userEmail ? <span>{userEmail}</span> : null}
                </div>
                <button
                  aria-label="Close account menu"
                  onClick={() => {
                    shouldReturnAccountMenuFocusRef.current = true;
                    setIsAccountMenuOpen(false);
                  }}
                  type="button"
                >
                  <LuX aria-hidden="true" focusable="false" />
                </button>
              </div>
              <section className="adpulse-user-menu__section adpulse-workspace-switcher">
                {workspaceError ? (
                  <div>
                    <p className="error-text">{workspaceError}</p>
                    {onWorkspaceRefresh ? <button className="secondary-button" type="button" onClick={() => void onWorkspaceRefresh().catch(() => undefined)}>Retry workspace list</button> : null}
                  </div>
                ) : null}
                <label>
                  <span>Active workspace</span>
                  <select
                    aria-label="Active workspace"
                    disabled={workspacesLoading || (!workspaces?.length && !canCreateWorkspace)}
                    onChange={(event) => handleWorkspaceSelect(event.target.value)}
                    value={workspaceSelectValue}
                  >
                    {!selectedWorkspace && !isNewWorkspaceSelected ? <option disabled value="">Select workspace</option> : null}
                    {(workspaces || []).map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspaceOptionLabels.get(workspace.id) || workspace.name}
                      </option>
                    ))}
                    {canCreateWorkspace ? <option value={NEW_WORKSPACE_SELECT_VALUE}>+ New workspace</option> : null}
                  </select>
                </label>
                {selectedWorkspace && !selectedWorkspace.canWrite && !isNewWorkspaceSelected ? (
                  <p className="muted-text">You can view this workspace, but only the owner can change integrations, reports, and audience data.</p>
                ) : null}
                {canCreateWorkspace && isNewWorkspaceSelected ? (
                  <form className="adpulse-workspace-create" onSubmit={(event) => void handleWorkspaceCreate(event)}>
                    <input
                      aria-label="New workspace name"
                      maxLength={120}
                      onChange={(event) => setNewWorkspaceName(event.target.value)}
                      placeholder="Client or brand name"
                      ref={newWorkspaceInputRef}
                      value={newWorkspaceName}
                    />
                    <button className="secondary-button adpulse-workspace-create__button" disabled={workspaceCreateSaving || !newWorkspaceName.trim()} type="submit">
                      {workspaceCreateSaving ? 'Creating...' : 'Create workspace'}
                    </button>
                    {workspaceCreateError ? <p className="error-text">{workspaceCreateError}</p> : null}
                  </form>
                ) : null}
              </section>
              {reportAccountFilterControl ? (
                <section className="adpulse-account-filter-section">
                  <div className="adpulse-user-menu__section-heading">
                    <strong>Report scope</strong>
                    <span>{accountScopeSummary}</span>
                  </div>
                  <ReportFilterMultiSelect
                    allLabel="All ad accounts"
                    disabled={reportAccountFilterControl.disabled}
                    itemLabelPlural="accounts"
                    itemLabelSingular="account"
                    label="Ads"
                    onChange={reportAccountFilterControl.onAdAccountChange}
                    options={reportAccountFilterControl.adAccountOptions}
                    values={reportAccountFilterControl.adAccountValues}
                  />
                  <ReportFilterMultiSelect
                    allLabel="All audience sources"
                    disabled={reportAccountFilterControl.disabled}
                    itemLabelPlural="sources"
                    itemLabelSingular="source"
                    label="Audience"
                    onChange={reportAccountFilterControl.onAudienceSourceChange}
                    options={reportAccountFilterControl.audienceSourceOptions}
                    values={reportAccountFilterControl.audienceSourceValues}
                  />
                  <ReportFilterMultiSelect
                    allLabel="All payment providers"
                    disabled={reportAccountFilterControl.disabled}
                    itemLabelPlural="providers"
                    itemLabelSingular="provider"
                    label="Payments"
                    onChange={reportAccountFilterControl.onPaymentProviderChange}
                    options={reportAccountFilterControl.paymentProviderOptions}
                    values={reportAccountFilterControl.paymentProviderValues}
                  />
                </section>
              ) : null}
              {audienceCalculationControl ? (
                <section className="adpulse-user-menu__section">
                  <div className="adpulse-user-menu__section-heading">
                    <strong>Audience basis</strong>
                    <span>How follower movement is counted</span>
                  </div>
                  <AudienceBasisSwitch control={audienceCalculationControl} />
                </section>
              ) : null}
              <nav aria-label="Account links" className="adpulse-user-menu__links">
                {[{ label: 'Integrations', to: '/app/integrations' }, ...webExtension().accountMenuItems, { label: 'Settings', to: '/app/settings' }]
                  .filter((item) => !('requiresWrite' in item && item.requiresWrite) || selectedWorkspace?.canWrite === true)
                  .filter((item) => !('minWorkspaces' in item && item.minWorkspaces) || (workspaces?.length ?? 0) >= item.minWorkspaces)
                  .filter((item) => !('isVisible' in item && item.isVisible) || (selectedWorkspace != null && item.isVisible(selectedWorkspace)))
                  .map((item) => (
                    <Link
                      aria-current={isActiveNavItem(pathname, item.to) ? 'page' : undefined}
                      key={item.to}
                      to={item.to}
                    >
                      {item.label}
                    </Link>
                  ))}
              </nav>
              <div aria-label="Theme" className="adpulse-theme-switch" data-resolved-theme={resolvedTheme} role="group">
                {themeItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = themePreference === item.value;

                  return (
                    <button
                      aria-pressed={isActive}
                      aria-label={`${item.label} theme`}
                      className={isActive ? 'is-active' : undefined}
                      key={item.label}
                      onClick={() => setThemePreference(item.value)}
                      title={item.label}
                      type="button"
                    >
                      <Icon aria-hidden="true" focusable="false" />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
