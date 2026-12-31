import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import { cairoDate } from '../../common/cairo-time';
import { notFound } from '../../common/errors';
import { weekNow, weekOf, type Week } from '../production/production-days';
import { ProductionStageRepository } from '../production/production-stage.repository';
import { AccessService } from '../rbac/access.service';
import { D, money } from '../stock/stock-view';
import { WageAccountRepository } from './wage-account.repository';
import { WageAccountsService, type PricedOutput, type WeekAccount } from './wage-accounts.service';
import { WageSettlementRepository } from './wage-settlement.repository';
import { WageSetupService } from './wage-setup.service';
import { paydayOf, payWeek } from './wage-weeks';
import type { PaydayDto, PaydayRowDto, StatementDto, WorkLineDto } from './wages.dto';

const VIEW = 'wages.view' as const;

/** قبض الصنايعية and كشف الحساب: what everyone made, took and is to receive for a week. Nothing here writes. */
@Injectable()
export class WagePaydayService {
  constructor(
    private readonly accounts: WageAccountsService,
    private readonly people: WageAccountRepository,
    private readonly settlements: WageSettlementRepository,
    private readonly stages: ProductionStageRepository,
    private readonly setup: WageSetupService,
    private readonly access: AccessService,
  ) {}

  async list(factoryId: string, asked?: string): Promise<PaydayDto> {
    await this.access.require(VIEW, { factoryId });
    const start = await this.setup.start();
    const week = this.setup.weekFrom(asked, start);
    const all = await this.accounts.load(factoryId, week, start);
    const latest = await this.settlements.findLatestWeeks(all.map((a) => a.worker.id));
    const steps = await this.stepNames();
    const sum = (of: (a: WeekAccount) => Decimal | null, rows = all) =>
      money(rows.reduce((s, a) => s.plus(of(a) ?? 0), D(0)));
    const paid = all.filter((a) => a.state === 'PAID');
    const toPay = all.filter((a) => a.state === 'PAID' || a.state === 'DUE');
    const missing = [...new Set(all.flatMap((a) => [...a.missing]))];
    return {
      ...weekView(week),
      totals: {
        pieces: all.reduce((s, a) => s + a.pieces, 0),
        piecePay: sum((a) => a.piecePay),
        pocketMoney: sum((a) => a.pocketMoney),
        advances: sum((a) => a.advances),
        toPay: sum((a) => a.net, toPay),
        toPayPeople: toPay.length,
        paid: sum((a) => a.net, paid),
      },
      missing: missing.map((stepId) => ({
        step: steps.get(stepId)!,
        workers: all.filter((a) => a.missing.has(stepId)).map((a) => a.worker.name),
      })),
      rows: all.map((a) => rowOf(a, latest.get(a.worker.id))),
    };
  }

  /** WG-15. A craftsman with nothing in the week still has a page, with an empty account. */
  async statement(workerId: string, asked?: string): Promise<StatementDto> {
    const found = await this.people.findWorker(workerId);
    if (!found) throw notFound('الصنايعي مش موجود', 'Craftsman not found');
    const { onNow, ...worker } = found;
    await this.access.require(VIEW, { factoryId: worker.factory.id });
    const start = await this.setup.start();
    const week = this.setup.weekFrom(asked, start);
    const [[account], payments, steps] = await Promise.all([
      this.accounts.load(worker.factory.id, week, start, [workerId]),
      this.settlements.findOf(workerId),
      this.stepNames(),
    ]);
    const live = payments.filter((p) => !p.cancelledAt);
    const { outputs = [], money: taken = [] } = account ?? {};
    const series = await this.people.findSeries([...new Set(outputs.map((o) => o.seriesId))]);
    const lineOf = (l: Omit<PricedOutput, 'id'>): WorkLineDto => ({
      day: l.workDate,
      step: steps.get(l.stepId)!,
      seriesNo: series.get(l.seriesId) ?? '',
      qty: l.qty,
      price: l.price && money(l.price),
      amount: l.price && money(l.price.mul(l.qty)),
    });
    /** A row that was written after its own week had been paid. */
    const lateIn = (day: string) => {
      const { from } = weekOf(day);
      return live.some((p) => p.weekFrom >= from && p.weekFrom < week.from) ? from : null;
    };
    const old = <T>(rows: T[], day: (r: T) => string) => rows.filter((r) => day(r) < week.from);
    return {
      ...weekView(week),
      worker,
      account: account
        ? rowOf(account, live.at(-1)?.weekFrom)
        : {
            id: worker.id,
            name: worker.name,
            isActive: worker.isActive,
            stations: onNow,
            pieces: 0,
            piecePay: '0.00',
            pocketMoney: '0.00',
            advances: '0.00',
            before: '0.00',
            net: '0.00',
            state: 'ZERO',
            settlement: null,
          },
      work: grouped(outputs.filter((o) => o.workDate >= week.from)).map(lineOf),
      money: taken
        .filter((m) => m.takenOn >= week.from)
        .map((m) => ({ day: m.takenOn, kind: m.kind, amount: money(D(m.amount)) })),
      before: {
        work: grouped(old(outputs, (o) => o.workDate)).map((o) => ({
          ...lineOf(o),
          correctsWeek: lateIn(o.workDate),
        })),
        money: old(taken, (m) => m.takenOn).map((m) => ({
          day: m.takenOn,
          kind: m.kind,
          amount: money(D(m.amount)),
          correctsWeek: lateIn(m.takenOn),
        })),
      },
      cancelled: payments
        .filter((p) => p.cancelledAt && p.weekFrom === week.from)
        .map((p) => ({
          id: p.id,
          net: money(D(p.net)),
          paidAt: p.paidAt,
          cancelledAt: p.cancelledAt!,
          reason: p.cancelReason!,
          by: { nameAr: p.cancelledBy!.fullNameAr, nameEn: p.cancelledBy!.fullNameEn },
        })),
    };
  }

  private async stepNames() {
    const stages = await this.stages.findAllWithSteps();
    return new Map(
      stages.flatMap((s) =>
        s.steps.map((p) => [
          p.id,
          { id: p.id, nameAr: p.nameAr, nameEn: p.nameEn, group: `${s.no}-${p.part}` },
        ]),
      ),
    );
  }
}

const weekView = (week: Week) => ({
  week,
  payday: paydayOf(week),
  /** Only the last week that ended can be paid (WG-11). */
  isPayable: week.from === payWeek().from,
  isRunning: week.from === weekNow().from,
  today: cairoDate(new Date()),
});

function rowOf(a: WeekAccount, latestPaid?: string): PaydayRowDto {
  const s = a.settlement;
  return {
    ...a.worker,
    stations: a.stations,
    pieces: a.pieces,
    piecePay: a.piecePay && money(a.piecePay),
    pocketMoney: money(a.pocketMoney),
    advances: money(a.advances),
    before: a.before && money(a.before),
    net: a.net && money(a.net),
    state: a.state,
    settlement: s && {
      id: s.id,
      payday: paydayOf({ to: s.weekTo }),
      paidAt: s.paidAt,
      paidBy: { nameAr: s.paidBy.fullNameAr, nameEn: s.paidBy.fullNameEn },
      isLatest: s.weekFrom === latestPaid,
    },
  };
}

/** One line for a day, step, series and price; sizes and corrections of the same day are added up. */
function grouped(rows: PricedOutput[]): PricedOutput[] {
  const lines = new Map<string, PricedOutput>();
  for (const o of rows) {
    const key = [o.workDate, o.stepId, o.seriesId, o.price?.toFixed(2)].join(' ');
    const line = lines.get(key);
    lines.set(key, line ? { ...line, qty: line.qty + o.qty } : o);
  }
  return [...lines.values()].filter((l) => l.qty !== 0);
}
