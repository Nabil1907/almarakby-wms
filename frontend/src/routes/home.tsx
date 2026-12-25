import { IconArrowUpRight, IconBrandWhatsapp, IconPhone } from '@tabler/icons-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/brand-logo';
import { LangSwitch } from '../components/lang-switch';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { getLang } from '../lib/lang';
import { loginUrl } from '../lib/site';
import { HOME } from './home-content';
import { WithName } from './home-name';
import { HomeSuits } from './home-suits';
import './home.css';

const telHref = (n: string) => `tel:+2${n.replace(/\D/g, '')}`;
const OUTSIDE = { target: '_blank', rel: 'noopener noreferrer' } as const;

/** The public page about the company. It reads nothing from the warehouse system. */
export function HomeRoute() {
  const { status } = useAuth();
  const lang = getLang();
  const t = S.publicHome;
  const { photos, founder, shop, phones, whatsapp, addresses, suitSizes } = HOME;
  const signedIn = status === 'authenticated';
  const { pageTitle } = t;
  const chat = whatsapp && `https://wa.me/${whatsapp}`;

  useEffect(() => {
    document.title = pageTitle;
    return () => {
      document.title = S.systemTitle;
    };
  }, [pageTitle]);

  return (
    <div className="home">
      <a href="#home-main" className="home-skip">
        {t.skip}
      </a>
      <div className="home-first">
        <header className="home-top">
          <a href="#home-main" className="home-logo" aria-label="ELMARAKBY SUITS">
            <BrandLogo kind="shield" on="dark-bg" height={48} />
          </a>
          <nav aria-label={t.menu}>
            <a href="#about">{t.about.nav}</a>
            <a href="#suits">{t.suits.title}</a>
            <a href="#steps">{t.steps.nav}</a>
            <a href="#contact">{t.contact.nav}</a>
          </nav>
          <LangSwitch />
          <Link to={signedIn ? '/' : loginUrl()} className="home-staff">
            {signedIn ? t.openSystem : t.staffLogin}
          </Link>
        </header>
        <div className="home-photo">
          <img
            src={photos.hero.large}
            srcSet={`${photos.hero.small} 900w, ${photos.hero.large} 1366w`}
            sizes="(max-width: 900px) 100vw, 58vw"
            alt=""
            width={1366}
            height={2048}
          />
        </div>
        <div className="home-hero" id="home-main" tabIndex={-1}>
          <h1>
            <WithName>{t.hero.title}</WithName>
          </h1>
          <p>{t.hero.text}</p>
          <div className="home-actions">
            {chat && (
              <a className="home-btn" href={chat} {...OUTSIDE}>
                <IconBrandWhatsapp size={22} aria-hidden /> {t.whatsapp}
              </a>
            )}
            <a className="home-btn line" href={shop.facebook} {...OUTSIDE}>
              {t.hero.shop}
            </a>
          </div>
        </div>
      </div>

      <div>
        <main>
          <section id="about" className="home-about">
            <h2>{t.about.title}</h2>
            <p>{t.about.text}</p>
          </section>

          <section id="suits" className="home-looks">
            <HomeSuits />
            <div className="home-sizes">
              <h3 id="home-sizes">{t.about.sizes}</h3>
              <ul dir="ltr" aria-labelledby="home-sizes">
                {suitSizes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          </section>

          <section className="home-own">
            <div className="home-photo">
              <img src={photos.lapel} alt="" width={1000} height={725} loading="lazy" />
            </div>
            <div>
              <h2>{t.ownCloth.title}</h2>
              <p>{t.ownCloth.text}</p>
              {chat && (
                <a className="home-btn" href={chat} {...OUTSIDE}>
                  <IconBrandWhatsapp size={22} aria-hidden /> {t.ownCloth.action}
                </a>
              )}
            </div>
          </section>

          <section id="steps" className="home-steps">
            <h2>{t.steps.title}</h2>
            <ol>
              {(['cloth', 'cutting', 'delivery'] as const).map((k) => (
                <li key={k}>
                  <h3>{t.steps[k].name}</h3>
                  <p>{t.steps[k].text}</p>
                </li>
              ))}
            </ol>
          </section>

          <picture className="home-photo home-wide">
            <source media="(max-width: 639px)" srcSet={photos.wide.small} />
            <img src={photos.wide.large} alt="" width={2048} height={1365} loading="lazy" />
          </picture>

          <section id="contact" className="home-contact">
            <div>
              <h2>{t.contact.title}</h2>
              <p>{t.contact.text}</p>
              {chat && (
                <a className="home-btn" href={chat} {...OUTSIDE}>
                  <IconBrandWhatsapp size={22} aria-hidden /> {t.whatsapp}
                </a>
              )}
            </div>
            <div className="home-ways">
              <section>
                <h3>{t.contact.phones}</h3>
                <ul>
                  {phones.map((n) => (
                    <li key={n}>
                      <a className="home-tel" href={telHref(n)} dir="ltr">
                        {n}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
              {addresses.map((a) => (
                <section key={a.label.en}>
                  <h3>{a.label[lang]}</h3>
                  <address>{a.text[lang]}</address>
                  {a.map && (
                    <a
                      className="home-map"
                      href={a.map}
                      {...OUTSIDE}
                      aria-label={`${t.contact.map}: ${a.label[lang]}`}
                    >
                      {t.contact.map} <IconArrowUpRight size={18} aria-hidden />
                    </a>
                  )}
                </section>
              ))}
            </div>
          </section>

          <section className="home-founder">
            <img src={founder.photo} alt="" width={540} height={540} loading="lazy" />
            <h2>
              <WithName>{founder.name[lang]}</WithName>
            </h2>
            <p>{t.about.founder}</p>
          </section>
        </main>

        <footer className="home-foot">
          <BrandLogo on="dark-bg" width={140} />
          <p>
            <WithName>{t.footer}</WithName>
          </p>
          <a href={shop.facebook} {...OUTSIDE}>
            <bdi>{shop.name}</bdi> {t.onFacebook}
          </a>
        </footer>

        {/* on phones, stays in reach once the first screen has scrolled away */}
        <div className="home-bar">
          {chat && (
            <a href={chat} {...OUTSIDE}>
              <IconBrandWhatsapp size={22} aria-hidden /> {t.whatsapp}
            </a>
          )}
          <a href={telHref(phones[0]!)}>
            <IconPhone size={20} aria-hidden /> {t.call}
          </a>
        </div>
      </div>
    </div>
  );
}
