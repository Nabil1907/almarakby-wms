import { IconAlertTriangle, IconCash } from '@tabler/icons-react';
import Decimal from 'decimal.js';
import { Link } from 'react-router-dom';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { KpiCard, KpiRow } from '../../components/kpi';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { PrintButton } from '../../components/print-button';
import { S } from '../../i18n';
import { qs } from '../../lib/master-data';
import { useName } from '../../lib/name';
import { useIsPhone } from '../../lib/phone';
import { useFactoriesFor } from '../../lib/production';
import {
  formatPay,
  isFound,
  stationsName,
  usePayday,
  type Payday,
  type PaydayRow,
} from '../../lib/wages';
import { Chip } from '../production/chip';
import { PayAction, ToReceive, usePaying, type Paying } from './pay';
import { SearchBox } from './search-box';
import { dayMonth, Started } from './started';
import { WeekArrows } from './week-arrows';

const t = S.wages.payday;

/** قبض الصنايعية: a week of one factory, one row for each craftsman. */
export const WagePaydayRoute = () => (
  <Started title={t.title}>{({ startWeek }) => <PaydayPage startWeek={startWeek} />}</Started>
);

const FILTERS = {
  all: () => true,
  due: (r: PaydayRow) => r.state === 'DUE',
  paid: (r: PaydayRow) => r.state === 'PAID' || r.state === 'PAID_LATER',
  review: (r: PaydayRow) => r.state === 'CARRIED' || r.state === 'MISSING_PRICE',
};
type Filter = keyof typeof FILTERS;

function PaydayPage({ startWeek }: { startWeek: string }) {
  const name = useName();
  const { get, set } = useUrlFilters();
  const factories = useFactoriesFor('wages.view');
  const factory = factories.find((f) => f.id === get('factoryId')) ?? factories[0];
  const { data, error } = usePayday(factory?.id, get('week'));
  const paying = usePaying(factory?.id, data);
  const phone = useIsPhone();

  const q = get('q');
  const filter: Filter = get('show') in FILTERS ? (get('show') as Filter) : 'all';
  const found = data?.rows.filter((r) => isFound(r, q)) ?? [];
  const rows = found.filter(FILTERS[filter]);
  const due = rows.filter(FILTERS.due);
  const narrowed = q !== '' || filter !== 'all';

  return (
    <>
      <PageHeader
        title={t.title}
        subtitle={
          data && t.sub(dayMonth(data.week.from), dayMonth(data.week.to), dayMonth(data.payday))
        }
        actions={
          data &&
          factory && (
            <>
              <PrintButton
                path={`/wages/payday/pdf${qs({ factoryId: factory.id, week: data.week.from })}`}
                fileName={`wages-${data.payday}`}
                perms={['wages.view']}
                label={t.print}
              />
              {data.isPayable && paying.mayPay && (
                <button
                  type="button"
                  className="ds-btn primary"
                  disabled={due.length === 0 || paying.busy}
                  onClick={() => paying.pay(due)}
                >
                  <IconCash size={18} aria-hidden />{' '}
                  {narrowed ? t.payShown(due.length) : t.payAll(due.length)}
                </button>
              )}
            </>
          )
        }
      />
      <div className="ds-toolbar">
        {factories.length > 1 &&
          factories.map((f) => (
            <Chip
              key={f.id}
              on={f === factory}
              label={name(f)}
              onClick={() => set('factoryId', f.id)}
            />
          ))}
        {data && (
          <WeekArrows
            week={data.week}
            first={startWeek}
            last={data.today}
            onOpen={(from) => set('week', from)}
          />
        )}
      </div>
      {error ? (
        <LoadError error={error} />
      ) : (
        data && (
          <>
            <Totals data={data} />
            {!data.isPayable && (
              <p className="pm-left pw-gap">
                {data.isRunning ? t.running(dayMonth(data.payday)) : t.older}
              </p>
            )}
            <Missing data={data} />
            {paying.refused}
            <div className="ds-toolbar wg-filters">
              <SearchBox value={q} onChange={(v) => set('q', v)} />
              {(Object.keys(FILTERS) as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={f === filter}
                  className={`ds-chipbtn sq soft${f === filter ? ' on' : ''}`}
                  onClick={() => set('show', f === 'all' ? '' : f)}
                >
                  {t.filters[f]} {found.filter(FILTERS[f]).length}
                </button>
              ))}
            </div>
            {rows.length > 0 && phone ? (
              <ul className="wg-cards">
                {rows.map((r) => (
                  <Card key={r.id} row={r} data={data} paying={paying} />
                ))}
              </ul>
            ) : rows.length > 0 ? (
              <Table rows={rows} data={data} paying={paying} />
            ) : (
              <EmptyState>{q ? S.wages.noOne : narrowed ? t.noneHere : t.none}</EmptyState>
            )}
          </>
        )
      )}
      {paying.dialogs}
    </>
  );
}

function Totals({ data: { totals: s } }: { data: Payday }) {
  return (
    <KpiRow>
      <KpiCard label={t.work} value={formatPay(s.piecePay)} note={S.wages.pieces(s.pieces)} />
      <KpiCard
        label={t.taken}
        value={formatPay(new Decimal(s.pocketMoney).plus(s.advances))}
        note={t.takenParts(formatPay(s.pocketMoney), formatPay(s.advances))}
      />
      <KpiCard label={t.toPay} value={formatPay(s.toPay)} note={t.people(s.toPayPeople)} />
      <KpiCard
        label={t.paidOut}
        value={<span className="ds-pos wg-kpi">{formatPay(s.paid)}</span>}
        note={t.rest(formatPay(new Decimal(s.toPay).minus(s.paid)))}
      />
    </KpiRow>
  );
}

/** WG-03: the accounts that wait for a price, with the way to write it. */
function Missing({ data }: { data: Payday }) {
  const name = useName();
  return data.missing.map(({ step, workers }) => (
    <p key={step.id} className="pm-warn pw-gap wg-missing">
      <IconAlertTriangle size={20} aria-hidden />
      <span>
        {t.missing(name(step), workers.length > 3 ? t.many(workers.length) : workers.join('، '))}
      </span>
      <Link
        to={`/wages/prices${qs({
          group: step.group,
          // A price can start from this week only while it is one of the last two.
          week: data.isPayable || data.isRunning ? data.week.from : undefined,
        })}`}
      >
        {t.writePrice}
      </Link>
    </p>
  ));
}

function Table({ rows, data, paying }: { rows: PaydayRow[]; data: Payday; paying: Paying }) {
  return (
    <div className="ds-tbl wg-tbl">
      <table>
        <thead>
          <tr>
            <th scope="col">{t.worker}</th>
            <th scope="col">{t.machine}</th>
            <th scope="col">{t.made}</th>
            <th scope="col">{t.pay}</th>
            <th scope="col">{t.took}</th>
            <th scope="col">{t.receives}</th>
            <th scope="col">
              <span className="ds-visually-hidden">{S.wages.pay.pay}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <Link
                  className="wg-name"
                  to={`/wages/worker/${r.id}${qs({ week: data.week.from })}`}
                >
                  {r.name}
                </Link>
                {!r.isActive && <span className="ds-chip muted wg-gap">{S.wages.stopped}</span>}
              </th>
              <td className="ds-muted">{stationsName(r.stations)}</td>
              <td className="ds-muted">{S.wages.pieces(r.pieces)}</td>
              <td>
                <WorkPay row={r} />
              </td>
              <td>
                <Taken row={r} />
              </td>
              <td className="wg-net">
                <ToReceive row={r} />
              </td>
              <td className="wg-act">
                <PayAction row={r} week={data} paying={paying} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same row on a phone: what they receive and the button, without moving anything sideways. */
function Card({ row, data, paying }: { row: PaydayRow; data: Payday; paying: Paying }) {
  return (
    <li className="ds-box wg-card">
      <div className="hd">
        <h2>
          <Link className="wg-name" to={`/wages/worker/${row.id}${qs({ week: data.week.from })}`}>
            {row.name}
          </Link>
          {!row.isActive && <span className="ds-chip muted wg-gap">{S.wages.stopped}</span>}
        </h2>
        <span className="wg-net">
          <ToReceive row={row} />
        </span>
      </div>
      <small className="ds-muted">
        {[stationsName(row.stations), S.wages.pieces(row.pieces)].filter(Boolean).join('، ')}
      </small>
      <div className="wg-two">
        <div>
          <span className="ds-muted">{t.pay}</span>
          <div>
            <WorkPay row={row} />
          </div>
        </div>
        <div>
          <span className="ds-muted">{t.took}</span>
          <div>
            <Taken row={row} />
          </div>
        </div>
      </div>
      <div className="wg-act wg-gap-top">
        <PayAction row={row} week={data} paying={paying} />
      </div>
    </li>
  );
}

function WorkPay({ row }: { row: PaydayRow }) {
  const owed = row.before !== null && new Decimal(row.before).gt(0);
  return (
    <>
      {row.piecePay === null ? (
        <span className="ds-chip tape">{t.noPrice}</span>
      ) : (
        formatPay(row.piecePay)
      )}
      {owed && <small>{S.wages.advances.owed(formatPay(row.before!))}</small>}
    </>
  );
}

/** Pocket money, advances and what was owed from before, with the parts under the sum. */
function Taken({ row }: { row: PaydayRow }) {
  const old = Decimal.max(0, new Decimal(row.before ?? 0).neg());
  const parts = [
    [S.wages.kind.POCKET, new Decimal(row.pocketMoney)],
    [S.wages.kind.ADVANCE, new Decimal(row.advances)],
    [t.old, old],
  ] as const;
  const sum = parts.reduce((s, [, amount]) => s.plus(amount), new Decimal(0));
  return (
    <>
      {formatPay(sum)}
      <small>
        {parts
          .filter(([, amount]) => amount.gt(0))
          .map(([label, amount]) => `${label} ${formatPay(amount)}`)
          .join(' + ')}
      </small>
    </>
  );
}
