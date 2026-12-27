import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const modulesDir = path.resolve(__dirname, '../../../modules/adPulse');

function listSourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSourceFiles(fullPath);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [fullPath] : [];
  });
}

/** The feature is the folder below modules/adPulse. Files directly in it, such as routes.ts, count one by one. */
function featureOf(filePath: string) {
  return path.relative(modulesDir, filePath).split(path.sep)[0].replace(/\.ts$/, '');
}

/** Imports that exist at run time, including `import()`. Type imports are erased and may point anywhere. */
function readRuntimeImports(filePath: string): string[] {
  const { outputText } = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  return [...outputText.matchAll(/require\("(\.[^"]+)"\)/g)].map((match) => path.resolve(path.dirname(filePath), match[1]));
}

function findCycle(graph: Map<string, Map<string, string>>): string[] | null {
  const done = new Set<string>();
  const visit = (feature: string, trail: string[]): string[] | null => {
    if (trail.includes(feature)) return [...trail.slice(trail.indexOf(feature)), feature];
    if (done.has(feature)) return null;
    for (const next of graph.get(feature)?.keys() || []) {
      const cycle = visit(next, [...trail, feature]);
      if (cycle) return cycle;
    }
    done.add(feature);
    return null;
  };
  for (const feature of graph.keys()) {
    const cycle = visit(feature, []);
    if (cycle) return cycle;
  }
  return null;
}

describe('AdPulse module dependencies', () => {
  it('has no cycle between features', () => {
    const graph = new Map<string, Map<string, string>>();
    for (const file of listSourceFiles(modulesDir)) {
      const from = featureOf(file);
      for (const target of readRuntimeImports(file).filter((item) => item.startsWith(modulesDir + path.sep))) {
        const to = featureOf(target);
        if (from === to) continue;
        const targets = graph.get(from) || new Map<string, string>();
        targets.set(to, `${path.relative(modulesDir, file)} imports ${path.relative(modulesDir, target)}`);
        graph.set(from, targets);
      }
    }

    expect(graph.size).toBeGreaterThan(20);
    const cycle = findCycle(graph);
    // The imports that close the cycle, so a failure says which one to turn around. See docs/architecture.md.
    expect(cycle?.slice(1).map((to, index) => graph.get(cycle[index])?.get(to)) ?? []).toEqual([]);
  });
});
