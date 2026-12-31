import { useState, type ReactNode } from 'react';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { formatDayMonth } from '../../lib/format';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import { addDays } from '../../lib/production-output';
import { setStartWeek, useWageSetup, useWageWrite, type WageSetup } from '../../lib/wages';
import { Chip } from '../production/chip';

const t = S.wages.start;
/** A date without a time, as the pages write it. */
export const dayMonth = (date: string) => formatDayMonth(`${date}T12:00:00Z`);

/** Every page of the module: until the owner picks the week pay starts from, a short card in place of the page. */
export function Started({
  title,
  children,
}: {
  title: string;
  children: (setup: WageSetup & { startWeek: string }) => ReactNode;
}) {
  const { data: setup, error } = useWageSetup();
  if (setup?.startWeek) return children({ ...setup, startWeek: setup.startWeek });
  return (
    <>
      <PageHeader title={title} />
      {error ? <LoadError error={error} /> : setup && <StartWeek setup={setup} />}
    </>
  );
}

export function StartWeek({ setup, onDone }: { setup: WageSetup; onDone?: () => void }) {
  const mayChoose = usePermission('wages.prices');
  const { paying, running } = setup.weeks;
  const [week, setWeek] = useState(setup.startWeek ?? paying);
  const save = useWageWrite(setStartWeek);
  const next = addDays(running, 7);
  const weeks = [...new Set([setup.startWeek ?? paying, paying, running, next])].sort();
  const label = (w: string) =>
    w === paying ? t.paying(dayMonth(w)) : w === running ? t.running(dayMonth(w)) : dayMonth(w);
  return (
    <section className="ds-box wg-start">
      <h2>{t.title}</h2>
      <p>{mayChoose ? t.why : t.wait}</p>
      {mayChoose && (
        <>
          <div className="ds-toolbar" role="group" aria-label={t.title}>
            {weeks.map((w) => (
              <Chip key={w} on={w === week} label={label(w)} onClick={() => setWeek(w)} />
            ))}
          </div>
          <div className="ds-row wrap">
            <button
              type="button"
              className="ds-btn primary"
              disabled={save.isPending}
              onClick={() =>
                save.mutate(week, {
                  onSuccess: () => {
                    notifyOk(t.saved);
                    onDone?.();
                  },
                })
              }
            >
              {t.save(dayMonth(week))}
            </button>
            {onDone && (
              <button type="button" className="ds-btn ghost" onClick={onDone}>
                {S.common.back}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
