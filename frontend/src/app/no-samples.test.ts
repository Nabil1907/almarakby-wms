import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

const SRC = resolve(__dirname, '..');
/** Development only: the design-system gallery, loaded behind `import.meta.env.DEV`. */
const DEV_ONLY = 'routes/dev-ui.tsx';
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.[^'"]+)['"]/g;

function fileOf(from: string, spec: string): string | undefined {
  const base = resolve(dirname(from), spec);
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((end) => base + end)
    .find((f) => existsSync(f) && statSync(f).isFile());
}

/** Every source file the app reaches from its entry, with the file that imports it. */
function reach(entry: string) {
  const seen = new Map<string, string>([[entry, '']]);
  const queue = [entry];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (!/\.tsx?$/.test(file) || relative(SRC, file) === DEV_ONLY) continue;
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const next = fileOf(file, spec);
      if (next && !seen.has(next)) {
        seen.set(next, file);
        queue.push(next);
      }
    }
  }
  return new Map([...seen].map(([f, by]) => [relative(SRC, f), relative(SRC, by)]));
}

const files = reach(join(SRC, 'main.tsx'));

it('no page people use reads sample data', () => {
  expect(files.size).toBeGreaterThan(80); // the walk really followed the imports
  const samples = [...files].filter(([f]) => /(^|\/)mock\//.test(f));
  expect(samples.map(([f, by]) => `${by} imports ${f}`)).toEqual([]);
});

it('the component gallery is only loaded in development', () => {
  expect(files.get(DEV_ONLY)).toBe('app/router.tsx');
  const router = readFileSync(join(SRC, 'app/router.tsx'), 'utf8');
  expect(router).not.toMatch(/^import .*dev-ui/m);
  expect(router).toMatch(/import\.meta\.env\.DEV\s*\?[^;]{0,200}?import\('\.\.\/routes\/dev-ui'\)/);
});
