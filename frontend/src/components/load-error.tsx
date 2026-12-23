import { S } from '../i18n';
import { ApiError } from '../lib/api';
import { getLang } from '../lib/lang';
import { SideDrawer } from './side-drawer';

/** What to tell the user when a request fails: no permission, not found, or the server's own message. */
export function loadErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return S.loadError.failed;
  if (error.status === 403) return S.loadError.forbidden;
  if (error.status === 404) return S.loadError.notFound;
  return error.localized(getLang()) || S.loadError.failed;
}

export function LoadError({ error }: { error: unknown }) {
  return (
    <div className="ds-empty" role="alert">
      {loadErrorText(error)}
    </div>
  );
}

/** A page whose record is still loading, or could not be loaded. Never blank. */
export function PagePending({ error }: { error?: unknown }) {
  return error ? <LoadError error={error} /> : <div className="ds-skel" style={{ height: 160 }} />;
}

/** A drawer whose record is still loading, or could not be loaded. */
export function DrawerPending({
  onClose,
  error,
  wide,
}: {
  onClose: () => void;
  error?: unknown;
  wide?: boolean;
}) {
  return (
    <SideDrawer open wide={wide} onClose={onClose} title={error ? S.loadError.title : '…'}>
      <PagePending error={error} />
    </SideDrawer>
  );
}
