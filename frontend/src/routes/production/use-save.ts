import { useMutation, useQueryClient } from '@tanstack/react-query';
import { S } from '../../i18n';
import { notifyOk } from '../../lib/notify';
import { PROD_KEY } from '../../lib/production';

/** A setup write: refreshes every production screen, says it was saved, then closes the drawer. */
export function useSetupSave(onDone?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (write: () => Promise<unknown>) => write(),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: PROD_KEY });
      notifyOk(S.md.saved);
      onDone?.();
    },
    // "The steps changed a moment ago": show what is there now.
    onError: () => qc.invalidateQueries({ queryKey: PROD_KEY }),
  });
}
