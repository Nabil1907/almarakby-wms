import { IconCheck } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import {
  checkPrices,
  formatPay,
  inBox,
  moneyTyped,
  savePrices,
  useWagePrices,
  useWageWrite,
  type SavePrices,
  type StepPrice,
  type WageSetup,
} from '../../lib/wages';
import { Chip } from '../production/chip';
import { dayMonth, Started, StartWeek } from './started';
import { WorkerPrices } from './worker-prices';

const t = S.wages.prices;

/** أسعار القطعة: what one piece of each step pays, from a week on. */
export const WagePricesRoute = () => (
  <Started title={t.title}>{(setup) => <Prices setup={setup} />}</Started>
);

function Prices({ setup }: { setup: WageSetup & { startWeek: string } }) {
  const mayWrite = usePermission('wages.prices');
  const { get, set } = useUrlFilters();
  const [moving, setMoving] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<{ body: SavePrices; paid: number } | null>(null);
  const [opened, setOpened] = useState<StepPrice | null>(null);
  const close = useCallback(() => setOpened(null), []);
  const { data, error, isPlaceholderData } = useWagePrices(get('week'));
  const save = useWageWrite(savePrices);
  const check = useMutation({
    mutationFn: async (body: SavePrices) => ({ body, paid: (await checkPrices(body)).alreadyPaid }),
    onSuccess: ({ body, paid }) => (paid > 0 ? setAsking({ body, paid }) : send(body)),
  });
  const send = (body: SavePrices) =>
    save.mutate(body, {
      onSuccess: () => {
        // Whatever was typed while it was on its way stays typed.
        const sent = new Map(body.prices.map((p) => [p.stepId, p.price]));
        setTyped((now) =>
          Object.fromEntries(
            Object.entries(now).filter(([id, v]) => moneyTyped(v)?.toFixed(2) !== sent.get(id)),
          ),
        );
        notifyOk(t.saved);
      },
    });

  if (!data)
    return (
      <>
        <PageHeader title={t.title} subtitle={t.sub} />
        {error && <LoadError error={error} />}
      </>
    );

  const tabs = [...new Set(data.steps.map(tabOf))];
  const tab = tabs.find((g) => g === get('group')) ?? tabs[0];
  const changed = data.steps.filter((s) => {
    const now = typed[s.id];
    return now !== undefined && !moneyTyped(now)?.eq(s.price ?? 0);
  });
  const wrong = changed.filter((s) => !moneyTyped(typed[s.id])?.gt(0));
  const ask = () =>
    check.mutate({
      fromWeek: data.fromWeek,
      prices: changed.map((s) => ({
        stepId: s.id,
        price: moneyTyped(typed[s.id])!.toFixed(2),
      })),
    });

  return (
    <>
      <PageHeader
        title={t.title}
        subtitle={t.sub}
        actions={
          mayWrite && (
            <button
              type="button"
              className="ds-btn primary"
              disabled={
                !changed.length ||
                !!wrong.length ||
                isPlaceholderData ||
                check.isPending ||
                save.isPending
              }
              onClick={ask}
            >
              <IconCheck size={18} aria-hidden /> {t.save}
            </button>
          )
        }
      />
      <div className="ds-toolbar">
        {tabs.map((g) => (
          <Chip
            key={g}
            on={g === tab}
            label={(S.prod.groups as Record<string, string>)[g] ?? g}
            onClick={() => set('group', g)}
          />
        ))}
      </div>
      <div className="ds-box wg-from" role="group" aria-label={mayWrite ? t.from : t.week}>
        <b>{mayWrite ? t.from : t.week}</b>
        {data.weeks.map((w, i) => (
          <button
            key={w}
            type="button"
            aria-pressed={w === data.fromWeek}
            className={`ds-chipbtn sq soft${w === data.fromWeek ? ' on' : ''}`}
            onClick={() => set('week', w)}
          >
            {i === 0 ? t.paying(dayMonth(w)) : t.weekOf(dayMonth(w))}
          </button>
        ))}
        <span className="ds-muted">{t.paidKeep}</span>
      </div>
      {error ? (
        <LoadError error={error} />
      ) : data.steps.length === 0 ? (
        <EmptyState>{t.none}</EmptyState>
      ) : (
        <div className={`ds-tbl wg-tbl${isPlaceholderData ? ' pw-wait' : ''}`}>
          <table>
            <thead>
              <tr>
                <th scope="col">{t.step}</th>
                <th scope="col">{t.price}</th>
                <th scope="col">{t.own.column}</th>
                <th scope="col">{t.made(dayMonth(data.fromWeek))}</th>
                <th scope="col">{t.pay}</th>
              </tr>
            </thead>
            <tbody>
              {data.steps
                .filter((s) => tabOf(s) === tab)
                .map((s, i) => (
                  <PriceRow
                    key={s.id}
                    no={i + 1}
                    step={s}
                    text={typed[s.id] ?? inBox(s.price)}
                    bad={wrong.includes(s)}
                    onOwn={mayWrite || s.own.people > 0 ? () => setOpened(s) : undefined}
                    onType={mayWrite ? (v) => setTyped((o) => ({ ...o, [s.id]: v })) : undefined}
                  />
                ))}
            </tbody>
          </table>
        </div>
      )}
      {moving ? (
        <StartWeek setup={setup} onDone={() => setMoving(false)} />
      ) : (
        <p className="ds-muted wg-foot">
          {t.starts(dayMonth(setup.startWeek))}
          {mayWrite && setup.canChange && (
            <button type="button" className="ds-btn ghost sm" onClick={() => setMoving(true)}>
              {t.move}
            </button>
          )}
        </p>
      )}
      {opened && (
        <WorkerPrices step={opened} fromWeek={data.fromWeek} mayWrite={mayWrite} onClose={close} />
      )}
      <ConfirmDialog
        open={!!asking}
        danger={false}
        title={t.save}
        message={asking && t.alreadyPaid(asking.paid)}
        confirmLabel={t.save}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking) send(asking.body);
        }}
      />
    </>
  );
}

const tabOf = (s: StepPrice) => `${s.stageNo}-${s.part}`;

function PriceRow({
  no,
  step,
  text,
  bad,
  onType,
  onOwn,
}: {
  no: number;
  step: StepPrice;
  text: string;
  bad: boolean;
  /** Without it the price is only read. */
  onType?: (text: string) => void;
  /** Opens the prices of single craftsmen on this step. */
  onOwn?: () => void;
}) {
  const name = useName();
  const price = moneyTyped(text);
  const has = !!price?.gt(0);
  // Whoever has a price of their own is paid that, whatever is typed here.
  const rest = step.made - step.own.made;
  const pay = has ? price!.mul(rest).plus(step.own.pay) : null;
  const isMissing = !has && (rest !== 0 || step.own.people === 0);
  return (
    <tr>
      <th scope="row">
        {no}. {name(step)}
      </th>
      <td>
        {onType ? (
          <span className="ds-cell">
            <input
              className={`ds-input wg-money${bad ? ' bad' : ''}`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              aria-label={`${t.price}، ${name(step)}`}
              aria-invalid={bad}
              value={text}
              onFocus={(e) => e.target.select()}
              onChange={(e) => onType(e.target.value)}
            />
            <span className="ds-muted">{S.wages.egp}</span>
          </span>
        ) : (
          has && formatPay(price!)
        )}
        {bad && (
          <small className="ds-neg" role="alert">
            {t.bad}
          </small>
        )}
        {step.later && (
          <small>{t.later(formatPay(step.later.price), dayMonth(step.later.fromWeek))}</small>
        )}
      </td>
      <td>
        {onOwn && (
          <button
            type="button"
            className={`ds-btn sm${step.own.people ? '' : ' ghost'}`}
            aria-label={`${t.own.open(step.own.people)}، ${name(step)}`}
            onClick={onOwn}
          >
            {t.own.open(step.own.people)}
          </button>
        )}
      </td>
      <td className="ds-muted">{S.wages.pieces(step.made)}</td>
      <td>
        {isMissing ? (
          <b className="ds-neg">{t.missing}</b>
        ) : (
          <b>{formatPay(pay ?? step.own.pay)}</b>
        )}
      </td>
    </tr>
  );
}
