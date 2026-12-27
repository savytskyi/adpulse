// Section 13 of the AGPL gives users of a modified network service a right to its source. An operator who changes
// AdPulse sets VITE_ADPULSE_SOURCE_URL to the source of the version they run.
const defaultSourceUrl = 'https://github.com/savytskyi/adpulse';

export function SourceNotice() {
  const sourceUrl = import.meta.env.VITE_ADPULSE_SOURCE_URL || defaultSourceUrl;

  return (
    <p className="muted-text">
      © 2026 Kyrylo Savytskyi. Free software under the{' '}
      <a href="https://www.gnu.org/licenses/agpl-3.0.html" rel="noreferrer" target="_blank">GNU AGPL, version 3</a>, without any
      warranty. <a href={sourceUrl} rel="noreferrer" target="_blank">Source code</a>{' · '}
      <a href="/THIRD-PARTY-NOTICES.txt" rel="noreferrer" target="_blank">Third-party software</a>
    </p>
  );
}
