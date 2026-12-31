import { useRef, useState, type ReactNode } from 'react';
import Decimal from 'decimal.js';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { S } from '../../i18n';
import { ApiError } from '../../lib/api';
import { getLang } from '../../lib/lang';
import { newId } from '../../lib/new-id';
import { notifyOk } from '../../lib/notify';
import { usePermission } from '../../lib/permissions';
import {
  cancelWages,
  formatPay,
  payWages,
  useWageWrite,
  type PaydayRow,
  type PayWeek,
} from '../../lib/wages';
import { NoteField } from '../production/production-dialog';
import { dayMonth } from './started';

const t = S.wages.pay;
export interface Paying {
  mayPay: boolean;
  busy: boolean;
  pay: (rows: PaydayRow[]) => void;
  cancel: (row: PaydayRow) => void;
  /** The questions before paying and cancelling, and why the server refused the last time. */
  dialogs: ReactNode;
  refused: ReactNode;
}

/** Paying one or many, and taking a payment back. Both ask first. */
export function usePaying(factoryId: string | undefined, week: PayWeek | undefined): Paying {
  const holdsKey = usePermission('wages.pay', { factoryId });
  const [asking, setAsking] = useState<PaydayRow[]>([]);
  const [cancelling, setCancelling] = useState<PaydayRow | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  // An answer may get lost on the way, so the same payment goes out under the same id until it is known to be done.
  const ids = useRef(new Map<string, string>());
  const idOf = (r: PaydayRow) => {
    const key = `${week?.week.from} ${r.id} ${r.net}`;
    if (!ids.current.has(key)) ids.current.set(key, newId());
    return ids.current.get(key)!;
  };
  const payment = useWageWrite(payWages);
  const removal = useWageWrite(cancelWages);
  const total = asking.reduce((sum, r) => sum.plus(r.net ?? 0), new Decimal(0));
  const [first] = asking;

  const send = () => {
    if (!factoryId || !week) return;
    payment.mutate(
      {
        factoryId,
        week: week.week.from,
        people: asking.map((r) => ({ id: idOf(r), workerId: r.id, net: r.net! })),
      },
      {
        onSuccess: (done) => {
          ids.current.clear();
          notifyOk(t.done(done.people, formatPay(done.net)));
        },
        onError: (e) => setError(e instanceof ApiError ? e.localized(getLang()) : null),
      },
    );
  };

  return {
    mayPay: holdsKey,
    busy: payment.isPending || removal.isPending,
    pay: (rows) => {
      setError(null);
      setAsking(rows);
    },
    cancel: (row) => {
      setError(null);
      setReason('');
      setCancelling(row);
    },
    refused: error && (
      <p className="pm-warn pw-gap" role="alert">
        {error}
      </p>
    ),
    dialogs: (
      <>
        <ConfirmDialog
          open={asking.length > 0}
          danger={false}
          title={first && asking.length === 1 ? t.askOne(first.name) : t.askMany(asking.length)}
          message={t.askTotal(formatPay(total))}
          confirmLabel={t.payAmount(formatPay(total))}
          onClose={() => setAsking([])}
          onConfirm={send}
        />
        <ConfirmDialog
          open={!!cancelling}
          title={t.cancelTitle(cancelling?.name ?? '', formatPay(cancelling?.net ?? 0))}
          message={
            <>
              {t.cancelWhy}
              <NoteField
                label={S.common.reason}
                placeholder={t.reasonPh}
                value={reason}
                onChange={setReason}
              />
            </>
          }
          confirmLabel={t.cancelConfirm}
          ready={reason.trim().length > 1}
          onClose={() => setCancelling(null)}
          onConfirm={() => {
            if (cancelling?.settlement)
              removal.mutate(
                { id: cancelling.settlement.id, reason: reason.trim() },
                { onSuccess: () => notifyOk(t.cancelled) },
              );
          }}
        />
      </>
    ),
  };
}

/** What can be done with an account, or what became of it. */
export function PayAction({
  row,
  week,
  paying,
}: {
  row: PaydayRow;
  week: PayWeek;
  paying: Paying;
}) {
  const { state, settlement } = row;
  switch (state) {
    case 'DUE':
      return (
        week.isPayable &&
        paying.mayPay && (
          <button
            type="button"
            className="ds-btn"
            aria-label={`${t.pay} ${row.name}`}
            disabled={paying.busy}
            onClick={() => paying.pay([row])}
          >
            {t.pay}
          </button>
        )
      );
    case 'PAID':
      return (
        <span className="ds-cell">
          <span className="ds-chip ok">{t.paid}</span>
          {settlement?.isLatest && paying.mayPay && (
            <button
              type="button"
              className="ds-btn ghost sm"
              aria-label={`${t.cancel} ${row.name}`}
              disabled={paying.busy}
              onClick={() => paying.cancel(row)}
            >
              {t.cancel}
            </button>
          )}
        </span>
      );
    case 'PAID_LATER':
      return <span className="ds-chip ok">{t.paidIn(dayMonth(settlement!.payday))}</span>;
    case 'CARRIED':
      return (
        <span className="ds-chip warn">
          {week.isPayable || week.isRunning ? t.carries : t.carried}
        </span>
      );
    case 'MISSING_PRICE':
      return <span className="ds-chip tape">{S.wages.noPrice}</span>;
    case 'ZERO':
      return <span className="ds-chip muted">{t.nothing}</span>;
  }
}

/** What they are to receive: never below zero, with the debt under it. */
export function ToReceive({ row }: { row: PaydayRow }) {
  if (row.net === null) return <b>{S.wages.notYet}</b>;
  const net = new Decimal(row.net);
  return (
    <>
      <b>{formatPay(Decimal.max(0, net))}</b>
      {net.lt(0) && <small className="ds-neg">{t.owes(formatPay(net.neg()))}</small>}
      {row.state === 'CARRIED' && net.gt(0) && <small>{t.goesNext}</small>}
    </>
  );
}
