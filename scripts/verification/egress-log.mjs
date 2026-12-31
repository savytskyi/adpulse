// Reads the record of no-egress.cjs and refusing-proxy.mjs.
//
//   node scripts/verification/egress-log.mjs <file> [program that has to be in it]...
//
// Fails when something tried to leave the verified stack, when the record is missing or damaged, and when a named program
// was not observed. Nothing is known about a program that did not load the guard.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function readEgress(file) {
  if (!existsSync(file)) throw new Error(`There is no record of outside connections at ${file}`);
  const entries = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const count = (values) => [...values.reduce((all, value) => all.set(value, (all.get(value) ?? 0) + 1), new Map())];
  const of = (event) => entries.filter((entry) => entry.event === event);
  return {
    programs: count(of('observed').map(({ program }) => program)).map(([program, processes]) => ({ program, processes })),
    refused: count(of('refused').map(({ kind, host, port, program }) => `${kind} ${host}${port ? `:${port}` : ''} from ${program}`)).map(([what, times]) => ({ what, times })),
    served: count(of('served').map(({ what }) => what)).map(([what, times]) => ({ what, times })),
  };
}

/** Throws with the reason, or returns what was observed. */
export function assertNoEgress(file, expected = []) {
  const { programs, refused, served } = readEgress(file);
  if (refused.length > 0) throw new Error(`Something tried to leave the verified stack:\n${refused.map(({ what, times }) => `  ${what}, ${times} time(s)`).join('\n')}`);
  const missing = expected.filter((name) => !programs.some(({ program }) => program.endsWith(name)));
  if (programs.length === 0 || missing.length > 0) throw new Error(`Not observed, so nothing is known about: ${missing.join(', ') || 'any program'}`);
  return { programs, served };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, ...expected] = process.argv.slice(2);
  try {
    const { programs, served } = assertNoEgress(file, expected);
    console.log(`ok  nothing tried to leave the stack. Observed: ${programs.map(({ program, processes }) => `${program} (${processes})`).join(', ')}`);
    if (served.length > 0) console.log(`    answered by the local exchange rates: ${served.map(({ what, times }) => `${what} (${times})`).join(', ')}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
