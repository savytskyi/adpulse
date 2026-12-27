export function DisconnectIntegrationDialog({
  confirmLabel,
  description,
  isOpen,
  onClose,
  onConfirm,
  title,
}: {
  confirmLabel: string;
  description: string;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  title: string;
}) {
  if (!isOpen) {
    return null;
  }

  return (
    <div className="integration-dialog-backdrop" onClick={onClose} role="presentation">
      <div
        aria-describedby="integration-disconnect-dialog-description"
        aria-labelledby="integration-disconnect-dialog-title"
        aria-modal="true"
        className="panel-card integration-dialog"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <span className="eyebrow">Confirm disconnect</span>
        <h3 className="integration-dialog__title" id="integration-disconnect-dialog-title">{title}</h3>
        <p id="integration-disconnect-dialog-description">{description}</p>
        <div className="integration-dialog__actions">
          <button className="secondary-button" onClick={onClose} type="button">
            Keep connected
          </button>
          <button className="secondary-button integration-dialog__confirm-button" onClick={() => void onConfirm()} type="button">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
