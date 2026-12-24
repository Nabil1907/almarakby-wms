import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as prismaClient from '@prisma/client';
import { PRISMA_ENUMS } from './enums';
import {
  AUDIT_EVENT_LABELS,
  DOCUMENT_STATUS_LABELS,
  ENUM_LABELS,
  PERMISSION_LABELS,
} from './labels.ar';
import {
  AUDIT_EVENT_LABELS_EN,
  DOCUMENT_STATUS_LABELS_EN,
  ENUM_LABELS_EN,
  PERMISSION_LABELS_EN,
} from './labels.en';
import { PERMISSION_KEYS } from './permissions';

describe('enums', () => {
  it.each(Object.entries(PRISMA_ENUMS))('%s matches the Prisma enum', (name, values) => {
    const prismaEnum = (prismaClient as unknown as Record<string, Record<string, string>>)[name];
    expect(Object.keys(values).sort()).toEqual(Object.keys(prismaEnum).sort());
  });

  it.each(Object.entries(PRISMA_ENUMS))(
    '%s has an Arabic label for every value',
    (name, values) => {
      const labels = ENUM_LABELS[name as keyof typeof ENUM_LABELS];
      expect(Object.keys(labels).sort()).toEqual(Object.keys(values).sort());
    },
  );

  it.each(Object.entries(PRISMA_ENUMS))(
    '%s has an English label for every value',
    (name, values) => {
      const labels = ENUM_LABELS_EN[name as keyof typeof ENUM_LABELS_EN];
      expect(Object.keys(labels).sort()).toEqual(Object.keys(values).sort());
      for (const v of Object.values(labels)) expect(v).toMatch(/^[\x20-\x7E]+$/);
    },
  );

  it('statuses and audit events have English labels with the same keys', () => {
    expect(Object.keys(DOCUMENT_STATUS_LABELS_EN).sort()).toEqual(
      Object.keys(DOCUMENT_STATUS_LABELS).sort(),
    );
    expect(Object.keys(AUDIT_EVENT_LABELS_EN).sort()).toEqual(
      Object.keys(AUDIT_EVENT_LABELS).sort(),
    );
  });

  it('every permission has an English label', () => {
    for (const key of PERMISSION_KEYS) expect(PERMISSION_LABELS_EN[key]).toMatch(/^[\x20-\x7E]+$/);
  });

  it('every permission has an Arabic label', () => {
    for (const key of PERMISSION_KEYS) expect(PERMISSION_LABELS[key]).toBeTruthy();
  });

  it('every action the code records has a name in the activity log', () => {
    const src = join(__dirname, '..');
    const recorded = new Set<string>();
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' }))
      if (file.endsWith('.ts') && !file.endsWith('.spec.ts'))
        for (const m of readFileSync(join(src, file), 'utf8').matchAll(
          /\baction: '([a-z_]+\.[a-z_.]+)'/g,
        ))
          recorded.add(m[1]);
    expect(recorded.size).toBeGreaterThan(50);
    const named = new Set<string>([...PERMISSION_KEYS, ...Object.keys(AUDIT_EVENT_LABELS)]);
    for (const extra of ['counts.submit', 'counts.recount']) recorded.add(extra);
    expect([...recorded].filter((a) => !named.has(a))).toEqual([]);
  });
});
