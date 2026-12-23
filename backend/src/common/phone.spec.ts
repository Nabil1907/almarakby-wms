import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['01012345678', '01012345678'],
    ['010 1234 5678', '01012345678'],
    ['+20 10 1234 5678', '01012345678'],
    ['0020 1012345678', '01012345678'],
    ['١٠١٢٣٤٥٦٧٨', '01012345678'],
    ['1012345678', '01012345678'],
    ['0225781234', '0225781234'],
  ])('%s → %s', (i, o) => expect(normalizePhone(i)).toBe(o));
  it.each(['abc', '123', ''])('%s is invalid', (i) => expect(normalizePhone(i)).toBeNull());
});
