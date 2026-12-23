import { Button, Center, Stack, Text, Title } from '@mantine/core';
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
    <Center h="60vh">
      <Stack align="center" gap="xs">
        <BrandLogo kind="shield" height={64} />
        <Title order={1}>403</Title>
        <Title order={3}>{S.forbidden.title}</Title>
        <Text c="dimmed">{S.forbidden.text}</Text>
        <Button component={Link} to="/" variant="light" mt="sm">
          {S.forbidden.back}
        </Button>
      </Stack>
    </Center>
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
