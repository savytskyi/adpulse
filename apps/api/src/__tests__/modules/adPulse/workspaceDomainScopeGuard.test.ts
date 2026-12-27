import fs from 'node:fs';
import path from 'node:path';

const sourceDir = path.resolve(__dirname, '../../..');
const adPulseSourceDir = path.resolve(__dirname, '../../../modules/adPulse');
const isolationDocPath = path.resolve(__dirname, '../../../../../../docs/adpulse-workspace-isolation.md');
const allowedDirectUserIdFiles = new Set([path.join('workspace', 'workspaceScope.ts')]);
const directRequestUserIdPattern = /\breq\.user(?:!|\?)?\.id\b/g;
const defaultWorkspaceFallbackPattern = /\bresolveDefaultWorkspaceScope\s*\(/;
const explicitDefaultWorkspaceFallbacks = new Map<string, string>();

function collectTypeScriptFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'generated' ? [] : collectTypeScriptFiles(fullPath);
    }

    return entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.spec.ts')
      ? [fullPath]
      : [];
  });
}

describe('AdPulse workspace domain scoping guard', () => {
  it('keeps workspace-scoped domain code from reading req.user.id directly', () => {
    const violations = collectTypeScriptFiles(adPulseSourceDir).flatMap((filePath) => {
      const relativePath = path.relative(adPulseSourceDir, filePath);
      if (allowedDirectUserIdFiles.has(relativePath)) {
        return [];
      }

      const source = fs.readFileSync(filePath, 'utf8');
      const matches = [...source.matchAll(directRequestUserIdPattern)];

      return matches.map((match) => `${relativePath}:${source.slice(0, match.index).split('\n').length}`);
    });

    expect(violations).toEqual([]);
  });

  it('keeps default workspace fallbacks explicit and documented', () => {
    const fallbackFiles = collectTypeScriptFiles(sourceDir).flatMap((filePath) => {
      const relativePath = path.relative(sourceDir, filePath);
      if (relativePath === 'modules/adPulse/workspace/workspaceTenant.ts') {
        return [];
      }

      const source = fs.readFileSync(filePath, 'utf8');
      return defaultWorkspaceFallbackPattern.test(source) ? [relativePath] : [];
    });
    const uniqueFallbackFiles = Array.from(new Set(fallbackFiles)).sort();

    expect(uniqueFallbackFiles).toEqual(Array.from(explicitDefaultWorkspaceFallbacks.keys()).sort());

    const isolationDoc = fs.readFileSync(isolationDocPath, 'utf8');
    for (const [filePath, rationale] of explicitDefaultWorkspaceFallbacks) {
      expect(isolationDoc).toContain(filePath);
      expect(isolationDoc).toContain(rationale);
    }
  });
});
