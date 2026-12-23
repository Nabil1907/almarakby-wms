import { createTheme, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';

/** The navy of the design tokens as a Mantine palette (shade 6 = --navy light). */
const navy: MantineColorsTuple = [
  '#eef1f8', '#d9deec', '#b3bcd9', '#8b99c4', '#6b7cb3', '#566aa8', '#1f2a44', '#1a2339', '#141b2e', '#0e1423',
];

export const theme = createTheme({
  fontFamily: "'Readex Pro', 'Segoe UI', Tahoma, system-ui, sans-serif",
  headings: { fontFamily: "'Readex Pro', 'Segoe UI', Tahoma, system-ui, sans-serif" },
  colors: { navy },
  primaryColor: 'navy',
  primaryShade: 6,
  defaultRadius: 'md',
  radius: { xs: '4px', sm: '8px', md: '10px', lg: '14px', xl: '20px' },
  focusRing: 'always',
  other: { tapeRing: '2.5px solid var(--tape)' },
});

/** Mantine reads its surface and text colours from the design tokens, so both agree in light and dark. */
export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: tokenMap(),
  dark: tokenMap(),
});

function tokenMap() {
  return {
    '--mantine-color-body': 'var(--bg)',
    '--mantine-color-text': 'var(--ink)',
    '--mantine-color-dimmed': 'var(--muted)',
    '--mantine-color-default': 'var(--surface)',
    '--mantine-color-default-hover': 'var(--hover)',
    '--mantine-color-default-color': 'var(--ink)',
    '--mantine-color-default-border': 'var(--line)',
    '--mantine-color-placeholder': 'var(--muted)',
    '--mantine-primary-color-filled': 'var(--navy)',
    '--mantine-primary-color-filled-hover': 'var(--navy)',
    '--mantine-color-anchor': 'var(--navy)',
    '--mantine-color-error': 'var(--warn)',
  };
}
