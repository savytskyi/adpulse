import { Link } from 'react-router-dom';
import { webExtension } from '../webExtension';

export function WorkspaceAccessPrompt({ onRetry, readOnly }: { onRetry?: () => void; readOnly: boolean }) {
  const { accessPrompt } = webExtension();
  return (
    <section className="panel-card integration-progress-card" role="status">
      <strong>{accessPrompt.title}</strong>
      <p>{readOnly ? accessPrompt.guest : accessPrompt.owner}</p>
      {(!readOnly && accessPrompt.action) || onRetry ? (
        <div className="button-row">
          {!readOnly && accessPrompt.action ? (
            <Link className="primary-button" to={accessPrompt.action.to}>{accessPrompt.action.label}</Link>
          ) : null}
          {onRetry ? <button className="secondary-button" onClick={onRetry} type="button">Check access again</button> : null}
        </div>
      ) : null}
    </section>
  );
}
