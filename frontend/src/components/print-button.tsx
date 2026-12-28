import { useMutation } from '@tanstack/react-query';
import { S } from '../i18n';
import { fetchBlob, openBlob } from '../lib/stock';
import { useAnyPermission } from '../lib/permissions';

/** Opens a paper's PDF; shown only to someone the server would print it for. */
export function PrintButton({
  path,
  fileName,
  perms,
  small,
  label = S.ds.print,
}: {
  path: string;
  fileName: string;
  perms: string[];
  small?: boolean;
  label?: string;
}) {
  const mayPrint = useAnyPermission(perms);
  const print = useMutation({
    mutationFn: async () => openBlob(await fetchBlob(path), `${fileName}.pdf`),
  });
  if (!mayPrint) return null;
  return (
    <button
      type="button"
      className={`ds-btn${small ? ' sm' : ''}`}
      disabled={print.isPending}
      onClick={() => print.mutate()}
    >
      {label}
    </button>
  );
}
