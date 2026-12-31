import { IconCheck } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { EmptyState } from '../../components/empty-state';
import { LoadError } from '../../components/load-error';
import { SideDrawer } from '../../components/side-drawer';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { notifyOk } from '../../lib/notify';
import {
  checkWorkerPrices,
  formatPay,
  inBox,
  isFound,
  moneyTyped,
  saveWorkerPrices,
  stationsName,
  useStepWorkers,
  useWageWrite,
  type SaveWorkerPrices,
  type StepPrice,
  type WorkerPrice,
} from '../../lib/wages';
import { SearchBox } from './search-box';
import { dayMonth } from './started';

const t = S.wages.prices;

/** Two people on one machine may be paid differently: the price of one craftsman on a step, in place of the step's. */
export function WorkerPrices({
  step,
  fromWeek,
  mayWrite,
  onClose,
}: {
  step: StepPrice;
  fromWeek: string;
  mayWrite: boolean;
  /** Must stay the same function, the drawer takes the focus again when it changes. */
  onClose: () => void;
}) {
  const name = useName();
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<{ body: SaveWorkerPrices; paid: number } | null>(null);
  const { data, error } = useStepWorkers(step.id, fromWeek);
  const save = useWageWrite(saveWorkerPrices);
  const send = (body: SaveWorkerPrices) =>
    save.mutate(body, {
      onSuccess: () => {
        notifyOk(t.own.saved);
        onClose();
      },
    });
  const check = useMutation({
    mutationFn: async (body: SaveWorkerPrices) => ({
      body,
      paid: (await checkWorkerPrices(body)).alreadyPaid,
    }),
    onSuccess: ({ body, paid }) => (paid > 0 ? setAsking({ body, paid }) : send(body)),
  });

  const all = data?.workers ?? [];
  const changed = all.filter((w) => {
    const now = typed[w.id];
    return now !== undefined && !moneyTyped(now)?.eq(w.price ?? 0);
  });
  // An empty box means the price of the step; a zero that was typed is a mistake.
  const isBad = (w: WorkerPrice) => {
    const now = typed[w.id];
    return now !== undefined && now.trim() !== '' && !moneyTyped(now)?.gt(0);
  };
  const found = all.filter((w) => isFound(w, q));
  const groups = [
    { title: null, people: found.filter((w) => w.isOnStep || w.price) },
    { title: t.own.others, people: found.filter((w) => !w.isOnStep && !w.price) },
  ].filter((g) => g.people.length > 0);

  return (
    <>
      <SideDrawer
        open
        onClose={onClose}
        title={t.own.title(name(step))}
        subtitle={data && (data.price ? t.own.stepPrice(formatPay(data.price)) : t.own.noStepPrice)}
        footer={
          mayWrite && (
            <button
              type="button"
              className="ds-btn primary"
              disabled={
                changed.length === 0 || all.some(isBad) || check.isPending || save.isPending
              }
              onClick={() =>
                check.mutate({
                  stepId: step.id,
                  fromWeek,
                  prices: changed.map((w) => {
                    const price = moneyTyped(typed[w.id])!;
                    return { workerId: w.id, price: price.isZero() ? null : price.toFixed(2) };
                  }),
                })
              }
            >
              <IconCheck size={18} aria-hidden /> {t.own.save}
            </button>
          )
        }
      >
        {mayWrite && <p className="ds-muted">{t.own.why(dayMonth(fromWeek))}</p>}
        <SearchBox value={q} onChange={setQ} />
        {error ? (
          <LoadError error={error} />
        ) : (
          data &&
          (groups.length === 0 ? (
            <EmptyState>{q ? S.wages.noOne : S.wages.noPeople}</EmptyState>
          ) : (
            groups.map((g) => (
              <section key={g.title ?? ''} className="wg-own">
                {g.title && <h3>{g.title}</h3>}
                <ul>
                  {g.people.map((w) => (
                    <Person
                      key={w.id}
                      worker={w}
                      stepPrice={data.price}
                      text={typed[w.id] ?? inBox(w.price)}
                      bad={isBad(w)}
                      onType={mayWrite ? (v) => setTyped((o) => ({ ...o, [w.id]: v })) : undefined}
                    />
                  ))}
                </ul>
              </section>
            ))
          ))
        )}
      </SideDrawer>
      <ConfirmDialog
        open={!!asking}
        danger={false}
        title={t.own.save}
        message={asking && t.alreadyPaid(asking.paid)}
        confirmLabel={t.own.save}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking) send(asking.body);
        }}
      />
    </>
  );
}

function Person({
  worker: w,
  stepPrice,
  text,
  bad,
  onType,
}: {
  worker: WorkerPrice;
  stepPrice: string | null;
  text: string;
  bad: boolean;
  onType?: (text: string) => void;
}) {
  const name = useName();
  const about = [stationsName(w.stations), name(w.factory), w.made ? S.wages.pieces(w.made) : ''];
  return (
    <li>
      <span>
        <b>{w.name}</b>
        {!w.isActive && <span className="ds-chip muted wg-gap">{S.wages.stopped}</span>}
        <small className="ds-muted">{about.filter(Boolean).join('، ')}</small>
        {w.later && (
          <small className="ds-muted">
            {w.later.price
              ? t.later(formatPay(w.later.price), dayMonth(w.later.fromWeek))
              : t.own.backToStep(dayMonth(w.later.fromWeek))}
          </small>
        )}
        {bad && (
          <small className="ds-neg" role="alert">
            {t.bad}
          </small>
        )}
      </span>
      {onType ? (
        <span className="ds-cell">
          <input
            className={`ds-input wg-money${bad ? ' bad' : ''}`}
            inputMode="decimal"
            autoComplete="off"
            placeholder={inBox(stepPrice)}
            aria-label={`${t.own.column}، ${w.name}`}
            aria-invalid={bad}
            value={text}
            onFocus={(e) => e.target.select()}
            onChange={(e) => onType(e.target.value)}
          />
          <span className="ds-muted">{S.wages.egp}</span>
        </span>
      ) : (
        <b className={w.price ? undefined : 'ds-muted'}>
          {(w.price ?? stepPrice) ? formatPay((w.price ?? stepPrice)!) : S.wages.noPrice}
        </b>
      )}
    </li>
  );
}
