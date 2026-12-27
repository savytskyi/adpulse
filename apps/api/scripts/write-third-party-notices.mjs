import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Writes the license and notice texts of the packages installed in node_modules.
// The runtime image runs this after pruning, so the file lists what that image contains.
const output = process.argv[2] || 'THIRD-PARTY-NOTICES.txt';
const licenseFile = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

function packageDirectories(modules) {
  if (!existsSync(modules)) return [];
  return readdirSync(modules, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || entry.name.startsWith('.')) return [];
    const directory = join(modules, entry.name);
    if (entry.name.startsWith('@')) {
      return readdirSync(directory).map((name) => join(directory, name)).flatMap(withNested);
    }
    return withNested(directory);
  });
}

function withNested(directory) {
  return [directory, ...packageDirectories(join(directory, 'node_modules'))];
}

const packages = new Map();
for (const directory of packageDirectories('node_modules')) {
  const manifestPath = join(directory, 'package.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!manifest.name || !manifest.version) continue;
  const legacy = [manifest.licenses].flat().filter(Boolean).map((item) => item.type || item).join(' OR ');
  const license = typeof manifest.license === 'string' ? manifest.license : manifest.license?.type || legacy;
  const texts = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && licenseFile.test(entry.name))
    .map((entry) => readFileSync(join(directory, entry.name), 'utf8').trim());
  const source = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  packages.set(`${manifest.name}@${manifest.version}`, { license, texts, source });
}

const undeclared = [...packages].filter(([, { license }]) => !license).map(([name]) => name);
if (undeclared.length > 0) {
  console.error(`These packages declare no license. Review them before distributing an image:\n  ${undeclared.join('\n  ')}`);
  process.exit(1);
}

const sections = [...packages].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, { license, texts, source }]) => [
  `## ${name} (${license})`,
  texts.length > 0 ? texts.join('\n\n') : `The package ships no license file.${source ? ` Source: ${source}` : ''}`,
].join('\n\n'));
writeFileSync(output, `# Third-party software in the AdPulse API\n\nThe web app has its own list at /THIRD-PARTY-NOTICES.txt.\n\n${sections.join('\n\n---\n\n')}\n`);

const counts = {};
for (const { license } of packages.values()) counts[license] = (counts[license] || 0) + 1;
console.log(`${packages.size} packages written to ${output}: ${Object.entries(counts).map(([license, count]) => `${license} ${count}`).join(', ')}`);
console.log(`Without a license file: ${[...packages].filter(([, { texts }]) => texts.length === 0).map(([name]) => name).join(', ') || 'none'}`);
