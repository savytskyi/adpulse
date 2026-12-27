import { spawnSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

// Fails if the repository tracks something that must not be published, or if a documentation link is broken.
const files = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).stdout.split('\0').filter(Boolean);
const problems = [];

const forbiddenNames = [
  /(^|\/)\.env(?!\.example$)/, /\.(pem|p8|p12|pfx|key|dump|bak|log|har|sqlite(?:3|-wal|-shm)?|bundle|zip|tgz|tar|gz|map)$/i,
  /(^|\/)(node_modules|dist|coverage|\.release-verify|test-results|playwright-report)\//,
  /(^|\/)(?:\.DS_Store|\.npmrc|ARCHITECTURE_AUDIT\.md|BUG_HUNT_REPORT\.md)$/,
  /(?:service-account.*|-firebase-adminsdk-.*)\.json$/i, /AdPulse-.*(audit|exposure|readiness|evidence)/i,
];
const maximumBytes = 700_000;
const machinePath = /(?:\/Users\/|\/home\/|C:\\\\?Users\\\\?)(?!me\b|node\b|runner\b)[A-Za-z][\w.-]+/;
const privateKey = /-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/g;

for (const file of files) {
  if (forbiddenNames.some((pattern) => pattern.test(file))) problems.push(`${file}: this kind of file does not belong in the repository`);
  // A submodule is listed like a file. It is checked in its own repository.
  if (!existsSync(file) || statSync(file).isDirectory()) continue;
  const generated = file.startsWith('apps/api/src/generated/');
  if (!generated && statSync(file).size > maximumBytes) problems.push(`${file}: larger than ${maximumBytes} bytes`);
  const content = readFileSync(file);
  if (content.includes(0)) continue;
  const text = content.toString('utf8');
  const path = text.replace(/https?:\/\/[^\s'"`)]+/g, '').match(machinePath);
  if (path && !/\/users\//.test(path[0])) problems.push(`${file}: path of a personal machine`);
  // Placeholders such as "abc" are fine. A key that parses is not, even in a test. Generate it in the test instead.
  for (const [block] of text.replaceAll('\\n', '\n').matchAll(privateKey)) {
    try {
      createPrivateKey(block);
      problems.push(`${file}: contains a usable private key`);
    } catch { /* A placeholder. */ }
  }
}

function anchors(markdown) {
  return new Set([...markdown.replace(/```[\s\S]*?```/g, '').matchAll(/^#+ (.+)$/gm)]
    .map(([, title]) => title.toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')));
}
for (const file of files.filter((name) => name.endsWith('.md') && existsSync(name))) {
  const text = readFileSync(file, 'utf8');
  for (const [, target] of text.replace(/```[\s\S]*?```/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/.test(target)) continue;
    const [path, anchor] = target.split('#');
    const destination = path ? normalize(join(dirname(file), path)) : file;
    if (!existsSync(destination)) problems.push(`${file}: broken link to ${target}`);
    else if (anchor && !anchors(readFileSync(destination, 'utf8')).has(anchor)) problems.push(`${file}: no heading for ${target}`);
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${files.length} files checked.`);
