import { IconArrowLeft, IconArrowRight } from '@tabler/icons-react';
import { useRef, useState } from 'react';
import { S } from '../i18n';
import { getLang } from '../lib/lang';
import { HOME } from './home-content';

/** Every photo of every suit in one row to swipe through, or the photos of one suit. */
export function HomeSuits() {
  const [picked, setPicked] = useState<string | null>(null);
  const row = useRef<HTMLUListElement>(null);
  const lang = getLang();
  const t = S.publicHome.suits;
  const rtl = lang === 'ar';
  // all together, the suits take turns: the first photo of each one, then the second of each
  const shown = HOME.suits
    .filter((s) => !picked || s.id === picked)
    .flatMap((s) => s.photos.map((p, turn) => ({ ...p, turn, name: s.name[lang] })))
    .sort((a, b) => a.turn - b.turn);

  /** To the first photo that is cut off at the far edge, or back by one photo. */
  const move = (step: 1 | -1) => {
    const el = row.current;
    if (!el) return;
    const edge = el.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(el).paddingInlineStart) || 0;
    // distances along the reading direction, from where the first photo rests
    const at = (li: Element) => {
      const r = li.getBoundingClientRect();
      const start = (rtl ? edge.right - r.right : r.left - edge.left) - pad;
      return { li, start, end: start + r.width };
    };
    const all = Array.from(el.children, at);
    const to =
      step === 1
        ? all.find((p) => p.start > 1 && p.end > edge.width - pad + 1)
        : all.reverse().find((p) => p.start < -1);
    to?.li.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  };
  const Previous = rtl ? IconArrowRight : IconArrowLeft;
  const Next = rtl ? IconArrowLeft : IconArrowRight;

  return (
    <>
      <div className="home-suits-head">
        <h2>{t.title}</h2>
        <div className="home-arrows">
          <button type="button" aria-label={t.previous} onClick={() => move(-1)}>
            <Previous size={22} aria-hidden />
          </button>
          <button type="button" aria-label={t.next} onClick={() => move(1)}>
            <Next size={22} aria-hidden />
          </button>
        </div>
      </div>
      <div className="home-pick" role="group" aria-label={t.title}>
        <button type="button" aria-pressed={!picked} onClick={() => setPicked(null)}>
          {t.all}
        </button>
        {HOME.suits.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={picked === s.id}
            onClick={() => setPicked(s.id)}
          >
            {s.name[lang]}
          </button>
        ))}
      </div>
      {/* a new key puts the row back at its start */}
      <ul key={picked ?? 'all'} ref={row} className="home-row" tabIndex={0} aria-label={t.title}>
        {shown.map(({ src, focus, name }) => (
          <li key={src} className={focus === undefined ? undefined : 'wide'}>
            <img
              src={src}
              alt={name}
              loading="lazy"
              style={focus === undefined ? undefined : { objectPosition: `${focus}% 50%` }}
            />
            <span aria-hidden>{name}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
