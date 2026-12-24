/**
 * Which of the two addresses this page was opened on. On a server with PUBLIC_ADDRESS (see
 * docs/deployment.md) the public page and the system each have their own; without it, as in
 * development, one address shows both.
 */
export type Site = 'public' | 'system' | 'both';

const PUBLIC_HOSTS = (import.meta.env.VITE_PUBLIC_ADDRESS ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

export function siteOf(hostname: string, publicHosts: string[] = PUBLIC_HOSTS): Site {
  if (publicHosts.length === 0) return 'both';
  return publicHosts.includes(hostname) ? 'public' : 'system';
}

export const SITE: Site = siteOf(window.location.hostname);

/** The login page, on the system's own address when the visitor is on the public one. */
export const loginUrl = (
  site: Site = SITE,
  system = import.meta.env.VITE_SYSTEM_ADDRESS,
): string => (site === 'public' && system ? `https://${system}/login` : '/login');
