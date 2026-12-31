import { IconArrowLeft, IconArrowRight } from '@tabler/icons-react';
import { S } from '../../i18n';
import { useLang } from '../../lib/lang';
import { addDays } from '../../lib/production-output';
import { dayMonth } from './started';

/** The week shown, and the ones around it: none before pay started, none after the running one. */
export function WeekArrows({
  week,
  first,
  last,
  onOpen,
}: {
  week: { from: string; to: string };
  /** The week pay starts from. */
  first: string;
  /** A day of the last week there is. */
  last: string;
  onOpen: (from: string) => void;
}) {
  const rtl = useLang() === 'ar';
  const Before = rtl ? IconArrowRight : IconArrowLeft;
  const After = rtl ? IconArrowLeft : IconArrowRight;
  const t = S.wages.week;
  return (
    <div className="pw-nav wg-end" role="group" aria-label={S.prod.week.title}>
      <button
        type="button"
        className="ds-btn"
        aria-label={S.prod.week.before}
        disabled={week.from <= first}
        onClick={() => onOpen(addDays(week.from, -7))}
      >
        <Before size={18} aria-hidden />
      </button>
      <b>{t(dayMonth(week.from), dayMonth(week.to))}</b>
      <button
        type="button"
        className="ds-btn"
        aria-label={S.prod.week.after}
        disabled={week.to >= last}
        onClick={() => onOpen(addDays(week.from, 7))}
      >
        <After size={18} aria-hidden />
      </button>
    </div>
  );
}
