export function ReportSectionCollapseButton({
  collapsed,
  label,
  onToggle,
}: {
  collapsed: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      aria-expanded={!collapsed}
      aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${label}`}
      className="secondary-button report-section-toggle"
      onClick={onToggle}
      type="button"
    >
      {collapsed ? 'Show' : 'Hide'}
    </button>
  );
}
