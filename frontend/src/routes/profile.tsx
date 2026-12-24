import { IconKey } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { PhotoEditor } from '../components/avatar';
import { Ltr } from '../components/doc-no';
import { InfoGrid } from '../components/info-grid';
import { PageHeader } from '../components/page-header';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { useName } from '../lib/name';

/** حسابي: the signed-in person's own picture and password. Their name and phone are the admin's to change. */
export function ProfileRoute() {
  const { user } = useAuth();
  const name = useName();
  if (!user) return null;
  return (
    <>
      <PageHeader title={S.profile.title} subtitle={S.profile.subtitle} />
      <div className="ds-panel">
        <PhotoEditor person={user} mine />
        <div style={{ marginTop: 18 }}>
          <InfoGrid
            items={[
              { label: S.users.name, value: name(user) },
              { label: S.users.username, value: <Ltr>{user.username}</Ltr> },
              { label: S.users.phone, value: user.phone ? <Ltr>{user.phone}</Ltr> : '—' },
            ]}
          />
        </div>
        <Link to="/change-password" className="ds-btn" style={{ marginTop: 18 }}>
          <IconKey size={16} aria-hidden /> {S.changePassword.link}
        </Link>
      </div>
    </>
  );
}
