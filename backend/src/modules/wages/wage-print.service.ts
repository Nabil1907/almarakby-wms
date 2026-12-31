import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDate, cairoDateTime } from '../../common/cairo-time';
import { ENUM_LABELS } from '../../common/labels.ar';
import { RequestContext } from '../../common/request-context';
import { DocumentPdfService } from '../documents/document-pdf.service';
import { SettingsService } from '../settings/settings.service';
import { FactoryRepository } from '../structure/factory.repository';
import { UserRepository } from '../users/user.repository';
import type { Station } from './wage-account.repository';
import { WagePaydayService } from './wage-payday.service';
import type { MoneyLineDto, PaydayRowDto, StatementDto, WorkLineDto } from './wages.dto';

const KIND = { POCKET: 'مصروف', ADVANCE: 'سلفة' };

/** The two papers of a payday. They show what the pages show, from the same answers. */
@Injectable()
export class WagePrintService {
  constructor(
    private readonly payday: WagePaydayService,
    private readonly pdf: DocumentPdfService,
    private readonly factories: FactoryRepository,
    private readonly settings: SettingsService,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
  ) {}

  /** WG-16: everyone of the week, whatever the page was searching for. */
  async list(factoryId: string, asked?: string): Promise<Buffer> {
    const data = await this.payday.list(factoryId, asked); // Checks who may see it.
    const { factory, ...frame } = await this.frame(factoryId);
    const rows = data.rows.map((r) => ({ ...r, takenAll: takenOf(r) }));
    return this.pdf.renderWageList({
      ...frame,
      doc: {
        titleAr: 'كشف قبض الصنايعية',
        number: dayMonth(data.payday),
        from: data.week.from,
        to: data.week.to,
        payday: data.payday,
        factory,
      },
      rows: rows.map((r) => ({
        name: r.name,
        stations: stationsText(r.stations),
        pieces: r.pieces,
        pay: r.piecePay && pay(r.piecePay),
        owed: r.before && new Decimal(r.before).gt(0) ? pay(r.before) : null,
        taken: pay(r.takenAll.sum),
        parts: r.takenAll.parts,
        net: r.net && pay(r.net),
        note: noteOf(r),
      })),
      totals: {
        pieces: pay(data.totals.pieces),
        pay: pay(data.totals.piecePay),
        taken: pay(rows.reduce((s, r) => s.plus(r.takenAll.sum), new Decimal(0))),
        net: pay(data.totals.toPay),
        people: data.totals.toPayPeople,
      },
    });
  }

  /** WG-17 */
  async statement(workerId: string, asked?: string): Promise<Buffer> {
    const data = await this.payday.statement(workerId, asked); // Checks who may see it.
    const { account, week, worker } = data;
    const { factory, ...frame } = await this.frame(worker.factory.id);
    const old = { work: data.before.work.map(workLine), money: data.before.money.map(moneyLine) };
    return this.pdf.renderWageStatement({
      ...frame,
      doc: {
        titleAr: 'كشف حساب صنايعي',
        number: `${dayMonth(week.from)} - ${dayMonth(week.to)}`,
        worker: worker.name,
        stations: stationsText(account.stations),
        from: week.from,
        to: week.to,
        factory,
        note: account.net === null ? 'فيه خطوة مالهاش سعر، فالحساب لسه مش كامل.' : noteOf(account),
        paidBy: account.state === 'PAID' ? account.settlement!.paidBy.nameAr : '',
      },
      tables: [
        {
          title: 'شغله',
          work: data.work.map(workLine),
          workTotal: { pieces: account.pieces, pay: account.piecePay && pay(account.piecePay) },
          empty: data.work.length ? null : 'مفيش شغل متسجل في الأسبوع ده',
        },
        {
          title: 'خده خلال الأسبوع',
          money: data.money.map(moneyLine),
          empty: data.money.length ? null : 'ماخدش حاجة في الأسبوع ده',
        },
        ...(old.work.length + old.money.length ? [{ title: 'من قبل كده', ...old }] : []),
      ],
      sum: sumOf(account),
    });
  }

  /** What stands around every paper. */
  private async frame(factoryId: string) {
    const [settings, factory, printedBy] = await Promise.all([
      this.settings.getAll(),
      this.factories.findById(factoryId),
      this.users.findArabicName(this.ctx.requireUserId()),
    ]);
    return {
      factory: factory?.nameAr ?? '',
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: factory?.addressAr ?? factory?.nameAr ?? '',
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
    };
  }
}

/** `26/12`, as it is written on the other papers. */
const dayMonth = (day: string) => day.slice(5).split('-').reverse().join('/');
const weekday = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', timeZone: 'UTC' });
const dated = (l: { day: string; correctsWeek?: string | null }) => ({
  weekday: weekday.format(new Date(`${l.day}T00:00:00Z`)),
  day: dayMonth(l.day),
  corrects: l.correctsWeek ? dayMonth(l.correctsWeek) : null,
});
/** `1,714` or `650.50`: piastres only when there are some. */
function pay(value: Decimal.Value): string {
  const d = new Decimal(value);
  return d.toFixed(d.isInteger() ? 0 : 2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
/** "مكنة 3 و8": each kind once. */
function stationsText(stations: Station[]): string {
  return [...new Set(stations.map((s) => s.kind))]
    .map((kind) => {
      const codes = stations.filter((s) => s.kind === kind).map((s) => s.code);
      return `${ENUM_LABELS.WorkstationKind[kind]} ${codes.join(' و')}`;
    })
    .join('، ');
}
const workLine = (l: WorkLineDto) => ({
  ...dated(l),
  step: l.step.nameAr,
  seriesNo: l.seriesNo,
  qty: l.qty,
  price: l.price && pay(l.price),
  amount: l.amount && pay(l.amount),
});
const moneyLine = (l: MoneyLineDto) => ({ ...dated(l), kind: KIND[l.kind], amount: pay(l.amount) });

/** Pocket money, advances and what was owed from before, as the page adds them up. */
function takenOf(r: PaydayRowDto) {
  const all: [string, Decimal][] = [
    [KIND.POCKET, new Decimal(r.pocketMoney)],
    [KIND.ADVANCE, new Decimal(r.advances)],
    ['قديم', Decimal.max(0, new Decimal(r.before ?? 0).neg())],
  ];
  return {
    sum: all.reduce((s, [, amount]) => s.plus(amount), new Decimal(0)),
    parts: all
      .filter(([, amount]) => amount.gt(0))
      .map(([label, amount]) => ({ label, amount: pay(amount) })),
  };
}

/** What became of an account that is not simply to be paid. */
function noteOf({ state, settlement }: PaydayRowDto): string | null {
  if (state === 'PAID') return `قبض يوم ${cairoDate(settlement!.paidAt)}`;
  if (state === 'PAID_LATER') return `اتقفل في قبض ${settlement!.payday}`;
  if (state === 'CARRIED') return 'يترحّل للقبض اللي بعده';
  return null;
}

/** Work − pocket money − advances ± what was open from before = to receive. */
function sumOf(a: StatementDto['account']) {
  const before = new Decimal(a.before ?? 0);
  const net = a.net === null ? null : new Decimal(a.net);
  const result = net?.lt(0) ? 'عليه للأسبوع الجاي' : a.state === 'PAID' ? 'قبض' : 'يقبض';
  const missing = 'لسه';
  return [
    { label: 'أجر الشغل', amount: a.piecePay ? pay(a.piecePay) : missing },
    { label: 'مصروف', amount: pay(new Decimal(a.pocketMoney).neg()) },
    { label: 'سلف', amount: pay(new Decimal(a.advances).neg()) },
    {
      label: before.gt(0) ? 'ليه من قبل كده' : 'عليه من قبل كده',
      amount: a.before === null ? missing : pay(before),
    },
    { label: result, amount: net ? pay(net.abs()) : missing },
  ];
}
