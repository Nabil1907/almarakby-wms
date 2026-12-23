import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildFabricCode, splitLegacyCustomerCode } from './fabric-code';

// The factory's own list is business data and stays out of the repository: on a machine without it, that one check
// is skipped.
const FACTORY_LIST = path.join(__dirname, '../../prisma/seed/data/factory-seed-data.json');
const itWithFactoryList = existsSync(FACTORY_LIST) ? it : it.skip;

describe('buildFabricCode', () => {
  it('builds a customer fabric code', () => {
    expect(
      buildFabricCode({ kind: 'CUSTOMER', designSerial: 2, colorCode: 3, customerCode: 2 }),
    ).toBe('C00200302');
  });

  it('builds company fabric codes for each origin', () => {
    expect(
      buildFabricCode({ kind: 'COMPANY', designSerial: 2, colorCode: 3, origin: 'EGYPTIAN' }),
    ).toBe('002003E');
    expect(
      buildFabricCode({ kind: 'COMPANY', designSerial: 2, colorCode: 3, origin: 'TURKISH' }),
    ).toBe('002003T');
    expect(
      buildFabricCode({ kind: 'COMPANY', designSerial: 2, colorCode: 3, origin: 'CHINESE' }),
    ).toBe('002003C');
  });

  it('grows the design part past 999 without affecting the stored width of older codes', () => {
    expect(
      buildFabricCode({ kind: 'CUSTOMER', designSerial: 2, colorCode: 3, customerCode: 2 }),
    ).toBe('C00200302');
    expect(
      buildFabricCode({ kind: 'CUSTOMER', designSerial: 1000, colorCode: 3, customerCode: 2 }),
    ).toBe('C100000302');
  });

  it('grows the customer part past 99', () => {
    expect(
      buildFabricCode({ kind: 'CUSTOMER', designSerial: 2, colorCode: 3, customerCode: 100 }),
    ).toBe('C002003100');
  });

  it('grows the color part past 999', () => {
    expect(
      buildFabricCode({ kind: 'COMPANY', designSerial: 2, colorCode: 1000, origin: 'EGYPTIAN' }),
    ).toBe('0021000E');
  });
});

describe('splitLegacyCustomerCode', () => {
  it('splits a legacy C+3+3+2 code into parts', () => {
    expect(splitLegacyCustomerCode('C00200302')).toEqual({
      designSerial: 2,
      colorCode: 3,
      customerCode: 2,
    });
  });

  it('returns null for a code that does not match the pattern', () => {
    expect(splitLegacyCustomerCode('002003E')).toBeNull();
    expect(splitLegacyCustomerCode('BITANA-0105')).toBeNull();
  });

  it('round-trips every legacy code back to the same string via buildFabricCode', () => {
    const codes = ['C00200302', 'C01100411', 'C00500109'];
    for (const code of codes) {
      const parts = splitLegacyCustomerCode(code);
      expect(parts).not.toBeNull();
      expect(buildFabricCode({ kind: 'CUSTOMER', ...parts! })).toBe(code);
    }
  });

  itWithFactoryList(
    'round-trips every one of the 228 legacy customer-material codes from the factory seed data',
    () => {
      const items = (
        JSON.parse(readFileSync(FACTORY_LIST, 'utf8')) as {
          customerMaterialItems: { code: string }[];
        }
      ).customerMaterialItems;
      expect(items.length).toBeGreaterThan(0);
      for (const { code } of items) {
        const parts = splitLegacyCustomerCode(code);
        expect(parts).not.toBeNull();
        expect(buildFabricCode({ kind: 'CUSTOMER', ...parts! })).toBe(code);
      }
    },
  );
});
