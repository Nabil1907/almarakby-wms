import { useMediaQuery } from '@mantine/hooks';

/** The same width at which the stylesheet changes to one column. */
export const useIsPhone = () =>
  useMediaQuery('(max-width: 600px)', false, { getInitialValueInEffect: false });
