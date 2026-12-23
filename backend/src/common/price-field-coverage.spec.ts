import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

/**
 * Sprint 4 fix 0.3: it must be impossible to add a cost/price/value/rate/amount field to a
 * response DTO without marking it `@PriceField()` (or explicitly `@NotAPrice()` with a reason).
 *
 * This is a static scan, not a runtime one: optional class fields with no initializer (the normal
 * style here, e.g. `unitCostEgp?: string`) never become own properties of `new Cls()`, so there is
 * nothing to `Reflect.getMetadata` on an empty instance. Response DTO classes are marked with a
 * `// @response-dto` comment on the line right above `export class X {`; every class marked that
 * way, anywhere in backend/src, is scanned here.
 */

const PRICE_NAME = /(cost|price|value|rate|amount)/i;
const SRC = path.join(__dirname, '..', '..', 'src');

function listTsFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full, base));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') && !entry.name.includes('demo'))
      out.push(path.relative(base, full));
  }
  return out;
}

function findResponseDtoClasses(): { file: string; name: string; lines: string[] }[] {
  const files = listTsFiles(SRC);
  const out: { file: string; name: string; lines: string[] }[] = [];
  for (const file of files) {
    const text = readFileSync(path.join(SRC, file), 'utf8');
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim().startsWith('// @response-dto')) continue;
      const header = lines[i + 1];
      const m = header?.match(/export class (\w+)/);
      if (!m) throw new Error(`${file}: "// @response-dto" must be immediately followed by "export class X {"`);
      // Collect the class body by brace depth, starting from the header line.
      let depth = 0;
      let started = false;
      const body: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j];
        for (const ch of line) {
          if (ch === '{') {
            depth++;
            started = true;
          } else if (ch === '}') depth--;
        }
        body.push(line);
        if (started && depth === 0) break;
      }
      out.push({ file, name: m[1], lines: body });
    }
  }
  return out;
}

describe('every response DTO property named like a price is masked (0.3)', () => {
  const classes = findResponseDtoClasses();

  it('found at least the known stock/roll response DTOs', () => {
    const names = classes.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(['StockRowDto', 'FactoryValueDto', 'WarehouseBalanceDto', 'RollDto', 'MovementDto', 'DraftLineDto']),
    );
  });

  for (const cls of findResponseDtoClasses()) {
    it(`${cls.file}#${cls.name}: every cost/price/value/rate/amount field is @PriceField() or @NotAPrice()`, () => {
      const offenders: string[] = [];
      // Skip the header (`export class X {`) and the closing brace line.
      for (const line of cls.lines.slice(1, -1)) {
        const fieldMatch = line.match(/^\s*(?:@\w+\([^)]*\)\s*)*(\w+)\s*[?!]?\s*[:=]/);
        if (!fieldMatch) continue;
        const fieldName = fieldMatch[1];
        if (fieldName === 'constructor') continue;
        if (!PRICE_NAME.test(fieldName)) continue;
        if (/@PriceField\(\)|@NotAPrice\(\)/.test(line)) continue;
        offenders.push(`${fieldName} (${line.trim()})`);
      }
      expect(offenders).toEqual([]);
    });
  }
});
