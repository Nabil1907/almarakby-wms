import { API_URL } from './api';

/**
 * The single place the frontend resolves "the logo" from. The URL is public (no auth needed, so
 * the login/loading/error screens can show it) and always points at the current logo: an admin
 * replacing it in /admin/settings changes what this URL serves immediately, no deploy needed.
 */
export function useBrand() {
  const logoUrl = (variant: 'dark' | 'light', shield = false) =>
    `${API_URL}/brand/logo?variant=${variant}${shield ? '&shield=true' : ''}`;
  return {
    /** Full logo (shield + wordmark), black-on-light. */
    logoDark: logoUrl('dark'),
    /** Full logo, white-on-dark (for the navy sidebar). */
    logoLight: logoUrl('light'),
    /** The shield alone, black. */
    shieldDark: logoUrl('dark', true),
    /** The shield alone, white. */
    shieldLight: logoUrl('light', true),
  };
}
