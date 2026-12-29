import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

/** The navy of the design tokens as a Mantine palette (shade 6 = --navy light). */
const navy: MantineColorsTuple = [
  '#eef2fa',
  '#dfe6f4',
  '#c0cde6',
  '#9fb0d4',
  '#7d93c4',
  '#5f7dbd',
  '#22386e',
  '#1c2f5d',
  '#17264b',
  '#111c38',
];

export const theme = createTheme({
  fontFamily: "'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, system-ui, sans-serif",
  headings: { fontFamily: "'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, system-ui, sans-serif" },
  colors: { navy },
  primaryColor: 'navy',
  primaryShade: 6,
  defaultRadius: 'md',
  radius: { xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  focusRing: 'always',
  // named, so global.css can tell the filled ones apart
  components: {
    Button: { defaultProps: { variant: 'filled' } },
    Badge: { defaultProps: { variant: 'filled' } },
  },
  other: { tapeRing: '2.5px solid var(--focus)' },
});

/** Mantine reads its surface and text colours from the design tokens, so both agree in light and dark. */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: tokenMap(),
  dark: tokenMap(),
});

/** One Mantine colour name in every way Mantine paints it: filled, light and outline. */
const paint = (name: string, solid: string, soft: string, text = solid) => ({
  [`--mantine-color-${name}-filled`]: solid,
  [`--mantine-color-${name}-filled-hover`]: solid,
  [`--mantine-color-${name}-light`]: soft,
  [`--mantine-color-${name}-light-hover`]: soft,
  [`--mantine-color-${name}-light-color`]: text,
  [`--mantine-color-${name}-outline`]: solid,
  [`--mantine-color-${name}-outline-hover`]: soft,
});

function tokenMap() {
  return {
    ...paint('navy', 'var(--navy)', 'var(--surface2)'),
    ...paint('green', 'var(--ok)', 'var(--ok-soft)'),
    ...paint('red', 'var(--warn)', 'var(--warn-soft)'),
    ...paint('yellow', 'var(--tape)', 'var(--tape-soft)', 'var(--ink)'),
    ...paint('orange', 'var(--tape)', 'var(--tape-soft)', 'var(--ink)'),
    ...paint('gray', 'var(--muted)', 'var(--surface2)'),
    '--mantine-color-body': 'var(--bg)',
    '--mantine-color-text': 'var(--ink)',
    '--mantine-color-dimmed': 'var(--muted)',
    '--mantine-color-default': 'var(--surface)',
    '--mantine-color-default-hover': 'var(--hover)',
    '--mantine-color-default-color': 'var(--ink)',
    '--mantine-color-default-border': 'var(--line2)',
    '--mantine-color-placeholder': 'var(--muted)',
    '--mantine-primary-color-filled': 'var(--navy)',
    '--mantine-primary-color-filled-hover': 'var(--navy)',
    '--mantine-color-anchor': 'var(--navy)',
    '--mantine-color-error': 'var(--warn)',
  };
}
