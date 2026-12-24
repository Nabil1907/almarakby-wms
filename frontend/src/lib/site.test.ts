import { expect, it } from 'vitest';
import { loginUrl, siteOf } from './site';

it('tells the public address from the system one', () => {
  const hosts = ['suits.example', 'www.suits.example'];
  expect(siteOf('suits.example', hosts)).toBe('public');
  expect(siteOf('www.suits.example', hosts)).toBe('public');
  expect(siteOf('wms.suits.example', hosts)).toBe('system');
  expect(siteOf('localhost', [])).toBe('both');
});

it('sends staff from the public address to the system', () => {
  expect(loginUrl('public', 'wms.suits.example')).toBe('https://wms.suits.example/login');
  expect(loginUrl('system', 'wms.suits.example')).toBe('/login');
  expect(loginUrl('both', undefined)).toBe('/login');
});
