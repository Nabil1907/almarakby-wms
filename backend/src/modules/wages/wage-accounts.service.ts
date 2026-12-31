import { Injectable } from '@nestjs/common';
import type Decimal from 'decimal.js';
import { D } from '../stock/stock-view';
import type { Week } from '../production/production-days';
import { accountOf, byWorker, priceBook, priceOfRow, type Account } from './wage-account';
import { WageAccountRepository, type MoneyRow, type OutputRow } from './wage-account.repository';
import { WagePriceRepository } from './wage-price.repository';
import { WageSettlementRepository, type Settlement } from './wage-settlement.repository';
import { byStation, stationsOf } from './wage-stations';
import { payWeek } from './wage-weeks';
import type { WageState } from './wages.dto';

export interface PricedOutput extends OutputRow {
  price: Decimal | null;
}
/** The account of one craftsman for one week, with the rows it is made of. */
export interface WeekAccount extends Account {
  worker: { id: string; name: string; isActive: boolean };
  stations: ReturnType<typeof stationsOf>;
  state: WageState;
  /** The payment that settled it: of this week, or of a later one. */
  settlement: Settlement | null;
  outputs: PricedOutput[];
  money: MoneyRow[];
}

/** Works out accounts from the ledgers, or reads them back from what was paid (rule 7). */
@Injectable()
export class WageAccountsService {
  constructor(
    private readonly accounts: WageAccountRepository,
    private readonly settlements: WageSettlementRepository,
    private readonly prices: WagePriceRepository,
  ) {}

  /** Everyone of the factory with work or money in the week, or with anything open; some of them when asked. */
  async load(
    factoryId: string,
    week: Week,
    start: string,
    workerIds?: string[],
  ): Promise<WeekAccount[]> {
    const query = { factoryId, workerIds, start, to: week.to, weekFrom: week.from };
    const [people, outputs, money, covering, prices] = await Promise.all([
      this.accounts.findWorkers(factoryId, workerIds),
      this.accounts.findOutputs(query),
      this.accounts.findMoney(query),
      this.settlements.findCovering(factoryId, week.from, workerIds),
      this.prices.findAll(),
    ]);
    const [made, took, priceOf] = [byWorker(outputs), byWorker(money), priceBook(prices)];
    return people
      .flatMap(({ onNow, ...worker }): WeekAccount[] => {
        const settlement = covering.get(worker.id) ?? null;
        const all = made.get(worker.id) ?? [];
        // A paid account holds what that payday took in and nothing newer; the others hold what is still open.
        const own = <T extends { settlementId: string | null }>(rows: T[]) =>
          rows.filter((r) => r.settlementId === (settlement?.id ?? null));
        const mine = own(all).map((o) => ({ ...o, price: priceOfRow(o, priceOf) }));
        const taken = own(took.get(worker.id) ?? []);
        const isPaid = settlement?.weekFrom === week.from;
        const account = isPaid ? snapshotOf(settlement) : accountOf(mine, taken, priceOf, week);
        const inWeek =
          mine.some((o) => o.workDate >= week.from) || taken.some((m) => m.takenOn >= week.from);
        // Old rows that add up to nothing are not worth a line for ever.
        if (!isPaid && !inWeek && (mine.length + taken.length === 0 || account.net?.isZero()))
          return [];
        return [
          {
            ...account,
            worker,
            stations: stationsOf(all, week, onNow),
            state: isPaid ? 'PAID' : settlement ? 'PAID_LATER' : stateOf(account, week),
            settlement,
            outputs: mine,
            money: taken,
          },
        ];
      })
      .sort((a, b) =>
        byStation({ ...a.worker, stations: a.stations }, { ...b.worker, stations: b.stations }),
      );
  }
}

function stateOf({ net }: Account, week: Week): WageState {
  if (!net) return 'MISSING_PRICE';
  if (net.isZero()) return 'ZERO';
  // Money that a past payday did not pay out waits for the next one, like a debt does.
  return net.lt(0) || week.from < payWeek().from ? 'CARRIED' : 'DUE';
}

const snapshotOf = (s: Settlement): Account => ({
  pieces: s.pieces,
  piecePay: D(s.piecePay),
  pocketMoney: D(s.pocketMoney),
  advances: D(s.advances),
  before: D(s.before),
  net: D(s.net),
  missing: new Set(),
});
