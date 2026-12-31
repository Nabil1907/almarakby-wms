import { IconCheck, IconWand } from '@tabler/icons-react';
import Decimal from 'decimal.js';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { EmptyState } from '../../components/empty-state';
import { useUrlFilters } from '../../components/filter-toolbar';
import { KpiCard, KpiRow } from '../../components/kpi';
import { LoadError } from '../../components/load-error';
import { PageHeader } from '../../components/page-header';
import { S } from '../../i18n';
import { useName } from '../../lib/name';
import { useIsPhone } from '../../lib/phone';
import { useFactoriesFor } from '../../lib/production';
import {
  formatPay,
  isFound,
  stationsName,
  useWageDay,
  type DayRow,
  type WageDay,
} from '../../lib/wages';
import { Chip } from '../production/chip';
import { SearchBox } from './search-box';
import { WeekArrows } from './week-arrows';
import { dayMonth, Started } from './started';
import { useDay, weekdayOf, type Day, type Kind } from './use-day';

const t = S.wages.advances;

/** المصروف والسلف: what every craftsman of a factory took on one day, in one save. */
export const WageAdvancesRoute = () => (
  <Started title={t.title}>{({ startWeek }) => <Advances startWeek={startWeek} />}</Started>
);

function Advances({ startWeek }: { startWeek: string }) {
  const { get } = useUrlFilters();
  const factories = useFactoriesFor('wages.advance');
  const factory = factories.find((f) => f.id === get('factoryId')) ?? factories[0];
  const asked = get('day');
  const { data, error } = useWageDay(factory?.id, asked);
  if (error || !data || !factory)
    return (
      <>
        <PageHeader title={t.title} subtitle={t.sub} />
        {error && <LoadError error={error} />}
      </>
    );
  return (
    <OneDay
      key={`${factory.id} ${data.day}`}
      asked={asked}
      data={data}
      factoryId={factory.id}
      startWeek={startWeek}
    />
  );
}

function OneDay({
  asked,
  data,
  factoryId,
  startWeek,
}: {
  asked: string;
  data: WageDay;
  factoryId: string;
  startWeek: string;
}) {
  const phone = useIsPhone();
  const name = useName();
  const { get, set } = useUrlFilters();
  const factories = useFactoriesFor('wages.advance');
  const day = useDay(factoryId, data, asked);
  /** Another day or factory that was asked for while something is not saved. */
  const [leaving, setLeaving] = useState<{ key: string; value: string } | null>(null);
  const go = (key: string, value: string) =>
    day.isDirty ? setLeaving({ key, value }) : set(key, value);

  const q = get('q');
  const rows = data.rows.filter((r) => isFound(r, q));
  const isToday = data.day === data.today;
  const paidOn = data.rows.find((r) => r.paidOn)?.paidOn;
  const usual = (
    <button type="button" className="ds-btn" onClick={() => day.fillUsual(rows)}>
      <IconWand size={18} aria-hidden /> {q ? t.usualShown : t.usualAll}
    </button>
  );
  const weekday = weekdayOf(data.day);

  return (
    <>
      <PageHeader
        title={phone ? (isToday ? t.phoneTitle : t.phoneTitleOf(weekday)) : t.title}
        subtitle={phone ? `${weekday} ${dayMonth(data.day)}` : t.sub}
        actions={
          <>
            {usual}
            {!phone && (
              <button
                type="button"
                className="ds-btn primary"
                disabled={!day.canSave}
                onClick={day.send}
              >
                <IconCheck size={18} aria-hidden /> {t.saveDay(weekday)}
              </button>
            )}
          </>
        }
      />
      <div className="ds-toolbar">
        {factories.length > 1 &&
          factories.map((f) => (
            <Chip
              key={f.id}
              on={f.id === factoryId}
              label={name(f)}
              onClick={() => f.id !== factoryId && go('factoryId', f.id)}
            />
          ))}
        <WeekArrows
          week={data.week}
          first={startWeek}
          last={data.today}
          onOpen={(from) => go('day', from)}
        />
      </div>
      <Days data={data} onOpen={(d) => d !== data.day && go('day', d)} />
      {paidOn && <p className="pm-warn pw-gap">{t.weekPaid(dayMonth(paidOn))}</p>}
      {!phone && <Totals data={data} day={day} isToday={isToday} weekday={weekday} />}
      <div className="ds-toolbar">
        <SearchBox value={q} onChange={(v) => set('q', v)} />
      </div>
      {rows.length === 0 ? (
        <EmptyState>{q ? S.wages.noOne : S.wages.noPeople}</EmptyState>
      ) : phone ? (
        <ul className="wg-cards">
          {rows.map((r) => (
            <Card key={r.id} row={r} day={day} />
          ))}
        </ul>
      ) : (
        <Table rows={rows} day={day} />
      )}
      {phone && (
        <div className="ds-fbar">
          <span className="wg-out">
            <small>{isToday ? t.today : t.ofDay(weekday)}</small>
            <b>{formatPay(day.out)}</b>
          </span>
          <button
            type="button"
            className="ds-btn primary"
            disabled={!day.canSave}
            onClick={day.send}
          >
            <IconCheck size={18} aria-hidden /> {t.save}
          </button>
        </div>
      )}
      <ConfirmDialog
        open={!!leaving}
        title={t.leaveTitle}
        message={t.leaveWhy}
        confirmLabel={t.leave}
        onClose={() => setLeaving(null)}
        onConfirm={() => {
          if (leaving) set(leaving.key, leaving.value);
        }}
      />
    </>
  );
}

/** The seven days of the week, the day off too. */
function Days({ data, onOpen }: { data: WageDay; onOpen: (day: string) => void }) {
  const chosen = useRef<HTMLButtonElement>(null);
  // On a phone the days are one line that moves sideways.
  useEffect(() => {
    void chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, []);
  return (
    <div className="ds-toolbar wg-days" role="group" aria-label={t.days}>
      {data.days.map((d) => (
        <button
          key={d.date}
          ref={d.date === data.day ? chosen : undefined}
          type="button"
          aria-pressed={d.date === data.day}
          disabled={!d.canOpen}
          className={`ds-chipbtn sq${d.date === data.day ? ' on' : ''}${d.isOff ? ' off' : ''}`}
          onClick={() => onOpen(d.date)}
        >
          {weekdayOf(d.date)} {dayMonth(d.date)}
          {d.isOff && `${S.prod.comma}${t.off}`}
        </button>
      ))}
    </div>
  );
}

const sumOf = (values: (string | null | undefined)[]) =>
  values.reduce((s, v) => s.plus(v ?? 0), new Decimal(0));

function Totals({
  data,
  day,
  isToday,
  weekday,
}: {
  data: WageDay;
  day: Day;
  isToday: boolean;
  weekday: string;
}) {
  const seesPay = data.rows.some((r) => r.pay);
  return (
    <KpiRow>
      <KpiCard
        label={isToday ? t.today : t.ofDay(weekday)}
        value={formatPay(day.out)}
        note={t.took(day.took)}
      />
      <KpiCard
        label={t.sinceStart}
        value={formatPay(sumOf(data.rows.map((r) => r.weekTaken)).plus(day.out))}
        note={t.both}
      />
      {seesPay && (
        <KpiCard
          label={t.work}
          value={formatPay(sumOf(data.rows.map((r) => r.pay?.piecePay)))}
          note={t.workFrom}
        />
      )}
    </KpiRow>
  );
}

function Table({ rows, day }: { rows: DayRow[]; day: Day }) {
  const seesPay = rows.some((r) => r.pay);
  return (
    <div className="ds-tbl wg-tbl">
      <table>
        <thead>
          <tr>
            <th scope="col">{t.worker}</th>
            {seesPay && <th scope="col">{t.made}</th>}
            <th scope="col">{t.takenBefore}</th>
            <th scope="col">{S.wages.kind.POCKET}</th>
            <th scope="col">{S.wages.kind.ADVANCE}</th>
            {seesPay && <th scope="col">{t.left}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <Who row={r} />
              </th>
              {seesPay && <td>{r.pay && <Made pay={r.pay} />}</td>}
              <td>
                <TakenBefore row={r} />
              </td>
              <td>
                <MoneyBox row={r} kind="POCKET" day={day} />
              </td>
              <td>
                <MoneyBox row={r} kind="ADVANCE" day={day} />
              </td>
              {seesPay && (
                <td>
                  <Left row={r} day={day} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Card({ row, day }: { row: DayRow; day: Day }) {
  return (
    <li className="ds-box wg-card">
      <div className="hd">
        <h2>{row.name}</h2>
        {row.pay && (
          <span>
            {!row.paidOn && `${t.left} `}
            <Left row={row} day={day} />
          </span>
        )}
      </div>
      <div className="wg-two">
        {(['POCKET', 'ADVANCE'] as const).map((kind) => (
          <div key={kind}>
            <span className="ds-muted" aria-hidden>
              {S.wages.kind[kind]}
            </span>
            <MoneyBox row={row} kind={kind} day={day} />
          </div>
        ))}
      </div>
    </li>
  );
}

const Who = ({ row }: { row: DayRow }) => (
  <>
    {row.name}
    {!row.isActive && <span className="ds-chip muted wg-gap">{S.wages.stopped}</span>}
    <small className="ds-muted">{stationsName(row.stations)}</small>
  </>
);

function Made({ pay }: { pay: NonNullable<DayRow['pay']> }) {
  const owed = pay.before && new Decimal(pay.before).gt(0);
  return (
    <>
      {pay.piecePay ? (
        formatPay(pay.piecePay)
      ) : (
        <span className="ds-chip tape">{S.wages.noPrice}</span>
      )}
      {owed && <small>{t.owed(formatPay(pay.before!))}</small>}
    </>
  );
}

/** What they took this week before the day, and what they still owed when it started. */
function TakenBefore({ row }: { row: DayRow }) {
  const old = Decimal.max(0, new Decimal(row.pay?.before ?? 0).neg());
  return (
    <>
      {formatPay(old.plus(row.weekTaken))}
      {old.gt(0) && <small>{t.old(formatPay(old))}</small>}
    </>
  );
}

function Left({ row, day }: { row: DayRow; day: Day }) {
  if (row.paidOn) return <span className="ds-chip ok">{t.paid}</span>;
  const left = day.left(row);
  if (!left) return <b>{S.wages.notYet}</b>;
  const over = left.lt(0);
  return (
    <>
      <b className={over ? 'ds-neg' : undefined}>{formatPay(left)}</b>
      {over && <small className="ds-neg">{t.over}</small>}
    </>
  );
}

function MoneyBox({ row, kind, day }: { row: DayRow; kind: Kind; day: Day }) {
  const saved = kind === 'POCKET' ? row.pocket : row.advance;
  const bad = day.isBad(row, kind);
  return (
    <>
      <input
        className={`ds-input wg-money${bad ? ' bad' : ''}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        aria-label={`${S.wages.kind[kind]}${S.prod.comma}${row.name}`}
        aria-invalid={bad}
        disabled={!!saved?.settledOn}
        value={day.text(row, kind)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => day.type(row, kind, e.target.value)}
      />
      {saved?.settledOn && <small>{t.settled(dayMonth(saved.settledOn))}</small>}
      {bad && (
        <small className="ds-neg" role="alert">
          {t.bad}
        </small>
      )}
    </>
  );
}
