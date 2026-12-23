import { cleanName, isArabicName, isEnglishName } from './names';

describe('names', () => {
  it('collapses spaces', () => expect(cleanName('  Turkish   Wool ')).toBe('Turkish Wool'));
  it('Arabic names need Arabic letters', () => {
    expect(isArabicName('صوف تركي')).toBe(true);
    expect(isArabicName('Wool 123')).toBe(false);
    expect(isArabicName('١٢٣')).toBe(false);
  });
  it.each([
    ['Charcoal Grey', true],
    ['Polyester/Viscose (70-30), A&B Co.', true],
    ['صوف', false],
    ['Wool_Blend', false],
    ['Wool!', false],
  ])('English name %s → %s', (v, ok) => expect(isEnglishName(v)).toBe(ok));
});
