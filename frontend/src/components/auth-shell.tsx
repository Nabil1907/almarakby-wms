import type { FormEventHandler, ReactNode } from 'react';
import { S } from '../i18n';
import { WithName } from '../routes/home-name';
import { BrandLogo } from './brand-logo';
import { LangSwitch } from './lang-switch';

/** The card of the pages outside the app's own shell (login, change password): the brand beside one form. */
export function AuthShell({
  title,
  error,
  onSubmit,
  children,
}: {
  title: string;
  /** The server's answer to the last try, above the fields. */
  error?: string | null;
  onSubmit: FormEventHandler;
  children: ReactNode;
}) {
  return (
    <div className="ds-login">
      <div className="ds-lshell">
        <aside className="ds-lbrand">
          <div className="ds-lbrand-top">
            <BrandLogo width={150} on="dark-bg" />
            <h2 style={{ margin: '26px 0 8px', fontSize: '1.3rem', color: 'var(--side-strong)' }}>
              {S.login.heroTitle}
            </h2>
            <p style={{ margin: 0, lineHeight: 1.7 }}>{S.login.heroSubtitle}</p>
          </div>
          <div className="ds-lbrand-foot">
            <WithName>{S.ds.brand}</WithName>
          </div>
        </aside>
        <form className="ds-lform" onSubmit={onSubmit}>
          <div style={{ display: 'flex' }}>
            <LangSwitch />
          </div>
          <h1>{title}</h1>
          <p className="ds-muted">
            <WithName>{S.ds.brand}</WithName>
          </p>
          {error && (
            <div role="alert" className="ds-chip warn ds-lnote">
              {error}
            </div>
          )}
          {children}
        </form>
      </div>
    </div>
  );
}
