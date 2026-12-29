import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { createContext, useContext } from 'react';

/** Opens the phone's full menu. Null outside the shell. */
export const OpenMenuContext = createContext<(() => void) | null>(null);
export const useOpenMenu = () => useContext(OpenMenuContext);

/** Pages that need the whole width: the panel opens over them, never beside them. */
const WIDE = ['/production', '/production/output'];

/** Whether the panel of the current section stays beside the page. The choice is kept on this computer. */
export function usePinnedPanel(pathname: string) {
  const [wanted, setWanted] = useLocalStorage({
    key: 'almarakby-menu-panel',
    defaultValue: true,
    getInitialValueInEffect: false,
  });
  const room = useMediaQuery('(min-width: 1280px)', true, { getInitialValueInEffect: false });
  return { pinned: wanted && !!room && !WIDE.includes(pathname), setPinned: setWanted };
}
