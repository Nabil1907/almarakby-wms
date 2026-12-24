import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/brand-logo';
import { LangSwitch } from '../components/lang-switch';
import { S } from '../i18n';
import { useAuth } from '../lib/auth-store';
import { getLang } from '../lib/lang';
import { loginUrl } from '../lib/site';
import { HOME } from './home-content';
import './home.css';

const telHref = (n: string) => `tel:+2${n.replace(/\D/g, '')}`;

/** The public page about the company. It reads nothing from the warehouse system. */
export function HomeRoute() {
  const { status } = useAuth();
  const lang = getLang();
  const t = S.publicHome;
  const { suits, steps, founders, shop, phones, whatsapp, addresses, suitSizes } = HOME;
  const signedIn = status === 'authenticated';
  const { pageTitle } = t;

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
      <header className="home-top">
        <a href="#home-main" className="home-logo" aria-label="ELMARAKBY SUITS">
          <BrandLogo kind="shield" on="light-bg" height={46} />
          <span aria-hidden="true" dir="ltr">
            <b>ELMARAKBY</b> SUITS
          </span>
        </a>
        <nav aria-label={t.menu}>
          <a href="#about">{t.about.nav}</a>
          <a href="#founders">{t.founders.nav}</a>
          <a href="#contact">{t.contact.nav}</a>
        </nav>
        <LangSwitch />
        <Link to={signedIn ? '/' : loginUrl()} className="home-staff">
          {signedIn ? t.openSystem : t.staffLogin}
        </Link>
      </header>

      <main id="home-main">
        <section className="home-hero">
          <div className="home-hero-text">
            <h1>{t.hero.title}</h1>
            <div>
              <p>{t.hero.text}</p>
              <div className="home-actions">
                <a className="home-btn" href="#contact">
                  {t.hero.contact}
                </a>
                <a
                  className="home-btn line"
                  href={shop.facebook}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.hero.shop}
                </a>
              </div>
            </div>
          </div>
          <div className="home-rack" role="img" aria-label={t.hero.suitsAlt} dir="ltr">
            {suits.map((src) => (
              <img key={src} src={src} alt="" width={1000} height={1234} />
            ))}
          </div>
        </section>

        <section className="home-sizes" aria-labelledby="home-sizes">
          <h2 id="home-sizes">{t.sizes}</h2>
          <ul dir="ltr">
            {suitSizes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>

        <section id="about" className="home-about">
          <h2>{t.about.title}</h2>
          <p>{t.about.text}</p>
          <ul>
            {(['cloth', 'cutting', 'delivery'] as const).map((k) => (
              <li key={k}>
                <img src={steps[k]} alt="" width={920} height={632} loading="lazy" />
                <h3>{t.about.steps[k].name}</h3>
                <p>{t.about.steps[k].text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="founders" className="home-founders">
          <h2>{t.founders.title}</h2>
          {founders.map((p) => (
            <div key={p.name.en}>
              <h3>{p.name[lang]}</h3>
              <p>{p.role[lang]}</p>
            </div>
          ))}
        </section>

        <section id="contact" className="home-contact">
          <h2>{t.contact.title}</h2>
          <div className="home-cols">
            <div>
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
              {whatsapp && (
                <a
                  className="home-btn"
                  href={`https://wa.me/${whatsapp}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.contact.whatsapp}
                </a>
              )}
            </div>
            {addresses.map((a) => (
              <div key={a.label.en}>
                <h3>{a.label[lang]}</h3>
                <address>{a.text[lang]}</address>
                {a.map && (
                  <a
                    className="home-btn line"
                    href={a.map}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${t.contact.map}: ${a.label[lang]}`}
                  >
                    {t.contact.map}
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="home-foot">
        <BrandLogo on="light-bg" width={130} />
        <p>{t.footer}</p>
        <a href={shop.facebook} target="_blank" rel="noopener noreferrer">
          <bdi>{shop.name}</bdi> {t.contact.onFacebook}
        </a>
      </footer>
    </div>
  );
}
