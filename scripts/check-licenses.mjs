import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Checks the installed runtime packages of an app against the licenses that may be combined with AGPL-3.0-only code.
// Usage: node scripts/check-licenses.mjs apps/api   (after npm ci in that directory)
const app = process.argv[2];
const allowed = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense']);
// Packages whose manifest is not a valid SPDX expression. The license text was read by hand.
const reviewed = new Map([['url-template', 'BSD-3-Clause']]);

function isAllowed(expression) {
  const inner = expression.replace(/^\((.*)\)$/, '$1');
  if (inner.includes(' OR ')) return inner.split(' OR ').some(isAllowed);
  return inner.split(' AND ').every((name) => allowed.has(name.trim()));
}

const lock = JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8'));
const counts = {};
const problems = [];
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path || entry.dev || entry.optional || entry.devOptional || entry.peer) continue;
  const manifestPath = join(app, path, 'package.json');
  if (!existsSync(manifestPath)) {
    problems.push(`${path} is not installed. Run npm ci first.`);
    continue;
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const legacy = [manifest.licenses].flat().filter(Boolean).map((item) => item.type || item).join(' OR ');
  const declared = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type || legacy;
  const license = reviewed.get(manifest.name) || declared;
  if (!license || !isAllowed(license)) problems.push(`${manifest.name}@${manifest.version}: ${license || 'no license declared'}`);
  counts[license] = (counts[license] || 0) + 1;
}
if (problems.length > 0) {
  console.error(`Review these runtime packages of ${app}:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`${app}: ${Object.entries(counts).sort(([, a], [, b]) => b - a).map(([name, count]) => `${name} ${count}`).join(', ')}`);
