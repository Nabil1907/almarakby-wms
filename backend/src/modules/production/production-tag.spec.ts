import { newTagCode, tagCode, tagUrl } from './production-tag';

describe('the code on a scan card', () => {
  it('has eight letters and digits that cannot be misread', () => {
    for (let i = 0; i < 200; i++) expect(tagCode(newTagCode())).toMatch(/^[^01ILOU]{8}$/);
  });
  it('is read in small letters too, and nothing else is one', () => {
    expect(tagCode(' 7kq4m2xd ')).toBe('7KQ4M2XD');
    for (const bad of ['7KQ4M2X', '7KQ4M2XDD', '7KQ4M2XO', '', "7KQ4M2X'"])
      expect(tagCode(bad)).toBeNull();
  });
  it('opens APP_URL, or the first address the browsers may come from', () => {
    const CORS_ORIGIN = 'https://a.example, https://b.example';
    expect(tagUrl({ CORS_ORIGIN }, 'X')).toBe('https://a.example/c/X');
    expect(tagUrl({ CORS_ORIGIN, APP_URL: 'https://c.example/' }, 'X')).toBe(
      'https://c.example/c/X',
    );
  });
});
