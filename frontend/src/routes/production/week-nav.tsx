import { IconArrowLeft, IconArrowRight } from '@tabler/icons-react';
import { S } from '../../i18n';
import { useLang } from '../../lib/lang';
import { formatDayMonth } from '../../lib/format';
import { addDays, type Week } from '../../lib/production-output';

const t = S.prod.week;

/** Saturday to Thursday, as on the paper. */
export const weekText = (w: Week) =>
  t.range(formatDayMonth(`${w.from}T12:00:00Z`), formatDayMonth(`${addDays(w.from, 5)}T12:00:00Z`));

/** The week before and the week after; an empty value is the running week. */
export function WeekNav({ week, onChange }: { week: Week; onChange: (from: string) => void }) {
  const rtl = useLang() === 'ar';
  const Before = rtl ? IconArrowRight : IconArrowLeft;
  const After = rtl ? IconArrowLeft : IconArrowRight;
  return (
    <div className="pw-nav" role="group" aria-label={t.title}>
      <button
        type="button"
        className="ds-btn"
        aria-label={t.before}
        onClick={() => onChange(addDays(week.from, -7))}
      >
        <Before size={18} aria-hidden />
      </button>
      <span>{week.isCurrent ? t.now : weekText(week)}</span>
      <button
        type="button"
        className="ds-btn"
        aria-label={t.after}
        disabled={week.isCurrent}
        onClick={() => onChange(addDays(week.from, 7))}
      >
        <After size={18} aria-hidden />
      </button>
      {!week.isCurrent && (
        <button type="button" className="ds-btn" onClick={() => onChange('')}>
          {t.back}
        </button>
      )}
    </div>
  );
}
