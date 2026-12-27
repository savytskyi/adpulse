import { useLayoutEffect, useRef } from 'react';

export type UnsavedChoice = 'save' | 'discard';
export type UnsavedAction = 'leave' | 'duplicate' | 'archive';

const actions = {
  leave: {
    description: 'Save your changes before leaving this page, or discard them.',
    save: 'Save and continue',
    discard: 'Discard changes',
  },
  duplicate: {
    description: 'Save your edits and copy that revision, or discard your edits and copy the saved revision.',
    save: 'Save and duplicate',
    discard: 'Discard edits and duplicate saved version',
  },
  archive: {
    description: 'Archiving takes the public page offline. Save your edits with the archive, or discard them.',
    save: 'Save and archive',
    discard: 'Discard edits and archive',
  },
};

export function UnsavedSmartLinkChangesDialog({ action, busy, error, onCancel, onChoose }: {
  action: UnsavedAction;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onChoose: (choice: UnsavedChoice) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  const labels = actions[action];
  return (
    <dialog
      aria-describedby="smart-link-unsaved-description"
      aria-labelledby="smart-link-unsaved-title"
      className="panel-card smart-link-pages__unsaved-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
      ref={ref}
    >
      <h3 id="smart-link-unsaved-title">Unsaved changes</h3>
      <p id="smart-link-unsaved-description">{labels.description}</p>
      {error ? <p role="alert">{error}</p> : null}
      <div className="button-row">
        <button autoFocus className="secondary-button" disabled={busy} onClick={onCancel} type="button">Cancel</button>
        <button className="secondary-button" disabled={busy} onClick={() => onChoose('discard')} type="button">{labels.discard}</button>
        <button className="primary-button" disabled={busy} onClick={() => onChoose('save')} type="button">{labels.save}</button>
      </div>
    </dialog>
  );
}
