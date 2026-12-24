import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { BrandLogo } from '../components/brand-logo';
import { PageLoader } from '../components/ui';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { usePermissions, useAnyPermission } from '../lib/permissions';

/** Everything behind the login: loads the session, forces the password change first. */
export function RequireAuth({ allowPasswordChange = false }: { allowPasswordChange?: boolean }) {
  const { status, user } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <PageLoader />;
  if (status === 'anonymous')
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user?.mustChangePassword && !allowPasswordChange)
    return <Navigate to="/change-password" replace />;
  return <Outlet />;
}

export function ForbiddenPage() {
  return (
    <div className="ds-forbid">
      <BrandLogo kind="shield" height={64} />
      <h1>403</h1>
      <h2>{S.forbidden.title}</h2>
      <p className="ds-muted">{S.forbidden.text}</p>
      <Link to="/" className="ds-btn primary">
        {S.forbidden.back}
      </Link>
    </div>
  );
}

/** A route the user can't access shows the Arabic 403 page, never a blank page. */
export function RequirePerm({ perm, children }: { perm: string; children: ReactNode }) {
  const { isLoading } = usePermissions();
  const allowed = useAnyPermission([perm]);
  if (isLoading) return <PageLoader />;
  return allowed ? <>{children}</> : <ForbiddenPage />;
}

/** Same as RequirePerm, but any one of several keys is enough. */
export function RequireAnyPerm({ perms, children }: { perms: string[]; children: ReactNode }) {
  const { isLoading } = usePermissions();
  const allowed = useAnyPermission(perms);
  if (isLoading) return <PageLoader />;
  return allowed ? <>{children}</> : <ForbiddenPage />;
}
