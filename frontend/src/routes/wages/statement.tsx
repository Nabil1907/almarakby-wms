import { IconArrowRight, IconCash, IconChevronDown } from '@tabler/icons-react';
import Decimal from 'decimal.js';
import { Fragment } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Ltr } from '../../components/doc-no';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { PagePending } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { PrintButton } from '../../components/print-button';
import { S } from '../../i18n';
import { formatDateTime } from '../../lib/format';
import { qs } from '../../lib/master-data';
import { useName } from '../../lib/name';
import {
  formatPay,
  stationsName,
  useWageStatement,
  type MoneyLine,
  type PaydayRow,
  type WageStatement,
  type WorkLine,
} from '../../lib/wages';
import { PayAction, usePaying } from './pay';
import { dayMonth, Started } from './started';
import { weekdayOf } from './use-day';
import { WeekArrows } from './week-arrows';

const t = S.wages.statement;

/** كشف حساب: how the pay of one craftsman for one week came about. */
export const WageStatementRoute = () => (
  <Started title={t.plain}>{({ startWeek }) => <StatementPage startWeek={startWeek} />}</Started>
);

function StatementPage({ startWeek }: { startWeek: string }) {
  const name = useName();
  const { id } = useParams<{ id: string }>();
  const { get, set } = useUrlFilters();
  const { data, error } = useWageStatement(id!, get('week'));
  const factory = data?.worker.factory;
  const paying = usePaying(factory?.id, data);
  const back = (
    <Link className="ds-more" to={`/wages${qs({ factoryId: factory?.id, week: data?.week.from })}`}>
      <IconArrowRight size={18} className="ds-flip" aria-hidden /> {S.wages.payday.title}
    </Link>
  );
  if (!data || !factory)
    return (
      <>
        {back}
        <PagePending error={error} />
      </>
    );
  const { account, week } = data;
  const canPay = account.state === 'DUE' && data.isPayable && paying.mayPay;
  return (
    <>
      {back}
      <PageHeader
        title={t.title(data.worker.name)}
        subtitle={[
          stationsName(account.stations),
          name(factory),
          !data.worker.isActive && S.wages.stopped,
          t.week(dayMonth(week.from), dayMonth(week.to)),
        ]
          .filter(Boolean)
          .join(S.prod.comma)}
        actions={
          <>
            <PrintButton
              path={`/wages/workers/${data.worker.id}/statement/pdf${qs({ week: week.from })}`}
              fileName={`wage-statement-${week.from}`}
              perms={['wages.view']}
              label={t.print}
            />
            {canPay && (
              <button
                type="button"
                className="ds-btn primary"
                disabled={paying.busy}
                onClick={() => paying.pay([account])}
              >
                <IconCash size={18} aria-hidden /> {S.wages.pay.payAmount(formatPay(account.net!))}
              </button>
            )}
          </>
        }
      />
      <div className="ds-toolbar">
        <WeekArrows
          week={week}
          first={startWeek}
          last={data.today}
          onOpen={(from) => set('week', from)}
        />
      </div>
      {paying.refused}
      <Sum account={account} />
      {!canPay && (
        <div className="ds-row wrap pw-gap">
          <PayAction row={account} week={data} paying={paying} />
          <span className="ds-muted">
            <Became data={data} />
          </span>
        </div>
      )}
      <div className="ds-two-up">
        <section className="ds-box main">
          <div className="hd">
            <h2>{t.work}</h2>
          </div>
          <Work lines={data.work} total={account} />
        </section>
        <section className="ds-box">
          <div className="hd">
            <h2>{t.took}</h2>
          </div>
          <Money lines={data.money} />
        </section>
      </div>
      <Before data={data} />
      {data.cancelled.length > 0 && (
        <section className="ds-sec">
          <h2>{t.cancelled}</h2>
          {data.cancelled.map((c) => (
            <p key={c.id} className="ds-muted">
              {formatPay(c.net)} · {formatDateTime(c.cancelledAt)} · {c.reason} · {name(c.by)}
            </p>
          ))}
        </section>
      )}
      {paying.dialogs}
    </>
  );
}

/** Work − pocket money − advances ± what was open from before = to receive. */
function Sum({ account: a }: { account: PaydayRow }) {
  const before = a.before === null ? null : new Decimal(a.before);
  const owed = before?.gt(0);
  const parts: [string, string, string | null][] = [
    ['', t.workPay, a.piecePay],
    ['−', S.wages.kind.POCKET, a.pocketMoney],
    ['−', t.advances, a.advances],
    [owed ? '+' : '−', owed ? t.owedBefore : t.owesBefore, before && before.abs().toFixed(2)],
  ];
  const net = a.net === null ? null : new Decimal(a.net);
  const result = net?.lt(0)
    ? t.owesNext
    : a.state === 'PAID'
      ? t.received
      : a.state === 'DUE'
        ? t.receives
        : t.result;
  return (
    <div className="ds-box wg-sum">
      {parts.map(([sign, label, amount]) => (
        <Fragment key={label}>
          {sign && <i aria-hidden>{sign}</i>}
          <span>
            <small>{label}</small>
            <b>{amount === null ? S.wages.notYet : formatPay(amount)}</b>
          </span>
        </Fragment>
      ))}
      <i aria-hidden>=</i>
      <span className="end">
        <small>{result}</small>
        <b className={net?.lt(0) ? 'ds-neg' : 'ds-pos'}>
          {net ? formatPay(net.abs()) : S.wages.notYet}
        </b>
      </span>
    </div>
  );
}

/** One line on an account that is not waiting for a button. */
function Became({ data: { account: a, ...week } }: { data: WageStatement }) {
  const name = useName();
  if (a.state === 'PAID')
    return t.paidBy(formatDateTime(a.settlement!.paidAt), name(a.settlement!.paidBy));
  if (a.state === 'PAID_LATER') return t.paidLater(dayMonth(a.settlement!.payday));
  if (a.state === 'MISSING_PRICE') return t.missing;
  if (a.state === 'CARRIED') return t.carried;
  if (a.state === 'DUE' && week.isRunning) return S.wages.payday.running(dayMonth(week.payday));
  return null;
}

const dayText = (day: string) => `${weekdayOf(day)} ${dayMonth(day)}`;

function Work({ lines, total }: { lines: (WorkLine & Late)[]; total?: PaydayRow }) {
  const name = useName();
  if (lines.length === 0) return <EmptyState>{t.noWork}</EmptyState>;
  return (
    <div className="ds-tbl wg-tbl in">
      <table>
        <thead>
          <tr>
            {[t.day, t.step, t.series, t.count, t.price, t.pay].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <th scope="row">
                {dayText(l.day)}
                <Corrects late={l} />
              </th>
              <td className="ds-muted">{name(l.step)}</td>
              <td className="ds-muted">
                <Ltr>{l.seriesNo}</Ltr>
              </td>
              <td className="ds-muted">
                <Ltr>{l.qty}</Ltr>
              </td>
              <td className="ds-muted">{l.price && formatPay(l.price)}</td>
              <td>
                {l.amount ? (
                  <b>{formatPay(l.amount)}</b>
                ) : (
                  <span className="ds-chip tape">{S.wages.noPrice}</span>
                )}
              </td>
            </tr>
          ))}
          {total && (
            <tr className="sumr">
              <td colSpan={3}>{t.total}</td>
              <td colSpan={2}>{total.pieces}</td>
              <td>{total.piecePay ? formatPay(total.piecePay) : S.wages.notYet}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Money({ lines }: { lines: (MoneyLine & Late)[] }) {
  if (lines.length === 0) return <EmptyState>{t.noMoney}</EmptyState>;
  return (
    <div className="ds-tbl wg-tbl in">
      <table>
        <thead>
          <tr>
            {[t.day, t.kind, t.amount].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <th scope="row">
                {dayText(l.day)}
                <Corrects late={l} />
              </th>
              <td>
                {l.kind === 'ADVANCE' ? (
                  <span className="ds-chip tape">{S.wages.kind.ADVANCE}</span>
                ) : (
                  <span className="ds-muted">{S.wages.kind.POCKET}</span>
                )}
              </td>
              <td>
                <b>{formatPay(l.amount)}</b>
              </td>
            </tr>
          ))}
          <tr className="sumr">
            <td colSpan={2}>{t.total}</td>
            <td>{formatPay(lines.reduce((s, l) => s.plus(l.amount), new Decimal(0)))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

interface Late {
  correctsWeek?: string | null;
}
const Corrects = ({ late }: { late: Late }) =>
  late.correctsWeek ? (
    <small className="ds-muted">{t.corrects(dayMonth(late.correctsWeek))}</small>
  ) : null;

/** WG-15: the lines behind «من قبل كده», closed until someone asks for them. */
function Before({ data: { before, account } }: { data: WageStatement }) {
  if (before.work.length + before.money.length === 0) return null;
  return (
    <details className="ds-box wg-before">
      <summary>
        <b>{t.before}</b>
        <span>{account.before === null ? S.wages.notYet : formatPay(account.before)}</span>
        <IconChevronDown size={18} aria-hidden />
      </summary>
      {before.work.length > 0 && <Work lines={before.work} />}
      {before.money.length > 0 && <Money lines={before.money} />}
    </details>
  );
}
