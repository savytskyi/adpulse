import { ReportsPageContent } from '../components/reports/page/ReportsPageContent';
import { useWorkspace } from '../context/WorkspaceContext';
import { useReportsPage } from '../hooks/useReportsPage';
import type { WorkspaceSummary } from '../lib/types';

export function ReportsPage() {
  const { selectedWorkspace } = useWorkspace();
  return <WorkspaceReports key={selectedWorkspace?.id} workspace={selectedWorkspace} />;
}

function WorkspaceReports({ workspace }: { workspace: WorkspaceSummary | null }) {
  return <ReportsPageContent {...useReportsPage(workspace)} />;
}
