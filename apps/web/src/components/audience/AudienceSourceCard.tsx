import { humanizeStatus } from '../../lib/formatters';

export function AudienceSourceCard({ isConnected, provider }: { isConnected: boolean; provider: string }) {
  return (
    <article className="panel-card audience-source-card">
      <h4>{humanizeStatus(provider)}</h4>
      <p>{isConnected ? 'Tracked source connected' : 'Not connected yet'}</p>
    </article>
  );
}
