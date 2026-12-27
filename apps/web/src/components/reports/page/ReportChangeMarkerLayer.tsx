import { ChangeMarkerDialog } from '../../ChangeMarkerDialog';
import type { ReportsPageData } from './ReportsPageContent.types';

export type ChangeMarkerLayerProps = Pick<ReportsPageData,
  | 'accountOptions'
  | 'activeMarker'
  | 'activeMarkerScopeSummary'
  | 'beginMarkerEdit'
  | 'closeMarkerDialog'
  | 'editingMarker'
  | 'endDate'
  | 'handleDeleteMarker'
  | 'handleSaveMarker'
  | 'isWorkspaceReadOnly'
  | 'markerActionError'
  | 'markerActionLoading'
  | 'markerActionMessage'
  | 'markerCampaignOptions'
  | 'markerFormState'
  | 'pendingMarkerDate'
  | 'reportCurrency'
  | 'selectedMarkerPeers'
  | 'setActiveMarkerId'
  | 'setMarkerFormState'
  | 'startDate'
>;

export function ReportChangeMarkerLayer({ props }: { props: ChangeMarkerLayerProps }) {
  const isOpen = Boolean(props.pendingMarkerDate || props.activeMarker);

  return (
    <>
      {!isOpen && props.markerActionError ? <p className="error-text">{props.markerActionError}</p> : null}
      {!isOpen && props.markerActionMessage ? <p>{props.markerActionMessage}</p> : null}
      <ChangeMarkerDialog
        accountOptions={props.accountOptions || []}
        activeMarker={props.activeMarker || null}
        activeMarkerScopeSummary={props.activeMarkerScopeSummary || null}
        editingMarker={Boolean(props.editingMarker)}
        endDate={props.endDate}
        isOpen={isOpen}
        markerActionError={props.markerActionError || null}
        markerActionLoading={props.markerActionLoading || 'idle'}
        markerActionMessage={props.markerActionMessage || null}
        markerCampaignOptions={props.markerCampaignOptions || []}
        markerFormState={props.markerFormState}
        onClose={props.closeMarkerDialog}
        onDelete={() => props.handleDeleteMarker?.(props.activeMarker || null)}
        onEdit={() => {
          if (props.activeMarker) {
            props.beginMarkerEdit?.(props.activeMarker);
          }
        }}
        onFormStateChange={(next) => props.setMarkerFormState((current) => ({ ...current, ...next }))}
        onSave={() => props.handleSaveMarker?.(props.activeMarker || null)}
        onSelectMarker={props.setActiveMarkerId}
        readOnly={Boolean(props.isWorkspaceReadOnly)}
        reportCurrency={props.reportCurrency || undefined}
        selectedMarkerPeers={props.selectedMarkerPeers || []}
        showAccountField={false}
        showCampaignField
        startDate={props.startDate}
      />
    </>
  );
}
