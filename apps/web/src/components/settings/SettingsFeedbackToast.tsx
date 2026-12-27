import type { SettingsFeedback } from '../../hooks/useSettingsFeedback';

/** The result of the last action. It stays on the screen, because the button can be far below the top of the page. */
export function SettingsFeedbackToast({ feedback: { clear, error, message } }: { feedback: SettingsFeedback }) {
  return (
    <div className="toast-stack">
      <div aria-live="polite" role="status">{message && !error ? <Toast onDismiss={clear} text={message} /> : null}</div>
      <div role="alert">{error ? <Toast isError onDismiss={clear} text={error} /> : null}</div>
    </div>
  );
}

function Toast({ isError = false, onDismiss, text }: { isError?: boolean; onDismiss: () => void; text: string }) {
  return (
    <div className={`action-toast action-toast--message${isError ? ' action-toast--error' : ''}`}>
      <p>{text}</p>
      <button className="secondary-button" onClick={onDismiss} type="button">Dismiss</button>
    </div>
  );
}
