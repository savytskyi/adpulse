import type { AccessRevocation } from '../../lib/types';

export const findOpenAccess = (revocations: AccessRevocation[] | undefined) => (revocations || []).filter(({ outcome }) => outcome !== 'revoked');

const reasons: Record<AccessRevocation['outcome'], string> = {
  revoked: 'Access was removed.',
  check: 'This provider ends everything that the same person connected to AdPulse together, and AdPulse asks for that only when nothing else needs it. If AdPulse is still listed there, remove it only when nobody needs it any more.',
  manual: 'AdPulse cannot remove the authorization at the provider for you.',
  failed: 'The provider did not confirm that the authorization ended.',
};

/** AdPulse has already deleted its own copy. This lists what may still be visible in the account at the provider. */
export function AccessRevocationNotice({ revocations }: { revocations: AccessRevocation[] }) {
  return (
    <div className="telegram-connect-callout" role="status">
      <strong>Check these authorizations</strong>
      <p>AdPulse deleted its own copy of every access key. These providers may still list AdPulse as an authorized app.</p>
      <ul>
        {revocations.map(({ label, manualRevocation, outcome, provider }, index) => (
          <li key={`${provider}-${index}`}><strong>{label}:</strong> {reasons[outcome]} {manualRevocation}</li>
        ))}
      </ul>
    </div>
  );
}
