import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Fails if the committed Prisma client differs from what the schema and the installed Prisma version produce.
// The new client stays in place, so a failed check can be fixed by committing the result.
const directory = join('src', 'generated', 'prisma');

function snapshot() {
  if (!existsSync(directory)) return new Map();
  return new Map(readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [relative(directory, path), createHash('sha256').update(readFileSync(path)).digest('hex')];
    }));
}

const before = snapshot();
const generated = spawnSync(process.execPath, ['./node_modules/prisma/build/index.js', 'generate'], { stdio: 'inherit' });
if (generated.status !== 0) process.exit(generated.status || 1);

const after = snapshot();
const changed = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).sort();
if (changed.length > 0) {
  console.error(`The Prisma client was out of date. ${changed.length} files changed in ${directory}:\n${changed.map((path) => `  ${path}`).join('\n')}`);
  process.exit(1);
}
console.log(`The Prisma client matches the schema (${after.size} files).`);
