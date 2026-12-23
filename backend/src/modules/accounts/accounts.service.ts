import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { normalizeSearch } from '../../common/arabic-search';
import { cairoDate } from '../../common/cairo-time';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { PermissionKey } from '../../common/permissions';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { formatGlobalDocNo } from '../documents/numbering/global-numbering.service';
import { AccessService } from '../rbac/access.service';
import { CurrencyRepository } from '../settings/currency.repository';
import { SettingsService } from '../settings/settings.service';
import { formatDocNo } from '../../common/document-number';
import { D, money } from '../stock/stock-view';
import { AccountRepository, type AccountEntry, type AccountSide } from './account.repository';
import type { CreatePaymentDto } from './accounts.dto';

const BASE_CURRENCY = 'EGP';
const KEYS: Record<AccountSide, { view: PermissionKey; pay: PermissionKey }> = {
  suppliers: { view: 'supplier_accounts.view', pay: 'supplier_accounts.pay' },
  customers: { view: 'customer_accounts.view', pay: 'customer_accounts.pay' },
};

/**
 * حسابات الموردين وحسابات العملاء: what is owed is worked out every time from the priced receipts or invoices, the returns and the
 * payments, one balance for each currency, so it can never disagree with them.
 * One party may deal with every factory: each user sees the lines of their own factories, and a balance of those.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly accounts: AccountRepository,
    private readonly currencies: CurrencyRepository,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
    private readonly settings: SettingsService,
  ) {}

  /** Which accounts are switched on; customers wait for the owner to choose their rules. */
  async features() {
    return { customers: (await this.settings.getAll())['customerAccounts.enabled'] };
  }

  /** The factories whose accounts the user may see. A grant on single warehouses is not enough for money. */
  private async seen(side: AccountSide): Promise<'ALL' | string[]> {
    const scope = await this.access.visible([KEYS[side].view]);
    await this.switchedOn(side);
    return scope === 'ALL' ? 'ALL' : scope.factoryIds;
  }

  private async switchedOn(side: AccountSide) {
    if (side === 'customers' && !(await this.features()).customers)
      throw conflict(
        'CUSTOMER_ACCOUNTS_OFF',
        'حسابات العملاء مقفولة من الإعدادات',
        undefined,
        'Customer accounts are switched off in the settings',
      );
  }

  /** Everyone with something in their account, the ones owed most first. */
  async list(side: AccountSide, q?: string) {
    const factoryIds = await this.seen(side);
    const [parties, entries] = await Promise.all([
      this.accounts.findParties(side),
      this.accounts.findEntries(side, factoryIds),
    ]);
    const byParty = new Map<string, AccountEntry[]>();
    for (const e of entries) byParty.set(e.partyId, [...(byParty.get(e.partyId) ?? []), e]);
    const words = normalizeSearch(q).split(' ').filter(Boolean);
    const items = parties
      .filter((p) => words.every((w) => p.searchText.includes(w)))
      // Whoever is searched for shows with an empty account too: a first payment may come before any goods.
      .filter((p) => words.length > 0 || byParty.has(p.id))
      .map((p) => {
        const own = byParty.get(p.id) ?? [];
        return {
          id: p.id,
          nameAr: p.nameAr,
          nameEn: p.nameEn,
          balances: balancesOf(own),
          unpriced: own.filter((e) => e.amount === null).length,
          lastAt: own.at(-1)?.at ?? null,
        };
      });
    const size = (x: (typeof items)[number]) =>
      Math.max(0, ...x.balances.map((b) => Number(b.balance)));
    return { items: items.sort((a, b) => size(b) - size(a)) };
  }

  async statement(side: AccountSide, partyId: string) {
    const factoryIds = await this.seen(side);
    const party = await this.partyOf(side, partyId);
    const entries = await this.accounts.findEntries(side, factoryIds, partyId);
    const running = new Map<string, Decimal>();
    const lines = entries.map((e) => {
      const balance = (running.get(e.currencyCode) ?? D(0)).plus(D(e.amount));
      running.set(e.currencyCode, balance);
      return {
        id: e.id,
        kind: e.kind,
        at: e.at,
        docNo: docNoOf(e),
        factory: { nameAr: e.factoryAr, nameEn: e.factoryEn },
        reference: e.reference,
        note: e.note,
        method: e.method,
        currencyCode: e.currencyCode,
        exchangeRate: D(e.exchangeRate).toString(),
        amount: e.amount === null ? null : money(D(e.amount)),
        balance: money(balance),
      };
    });
    return {
      party: { id: party.id, nameAr: party.nameAr, nameEn: party.nameEn },
      balances: balancesOf(entries),
      lines,
      cancelled: (await this.accounts.findCancelled(side, factoryIds, partyId)).map((p) => ({
        id: p.id,
        kind: p.kind,
        paidOn: p.paidOn,
        currencyCode: p.currencyCode,
        amount: money(D(p.amount)),
        reason: p.cancelReason,
        cancelledAt: p.cancelledAt,
        cancelledBy: p.cancelledBy && {
          nameAr: p.cancelledBy.fullNameAr,
          nameEn: p.cancelledBy.fullNameEn,
        },
      })),
    };
  }

  private async partyOf(side: AccountSide, id: string) {
    const party = (await this.accounts.findParties(side)).find((p) => p.id === id);
    if (!party) throw notFound('الحساب غير موجود', 'Account not found');
    return party;
  }

  async pay(side: AccountSide, partyId: string, dto: CreatePaymentDto) {
    const userId = this.ctx.requireUserId();
    await this.access.require(KEYS[side].pay, { factoryId: dto.factoryId });
    await this.switchedOn(side);
    await this.partyOf(side, partyId);
    if (D(dto.amount).lte(0))
      throw badRequest(
        'BAD_AMOUNT',
        'المبلغ لازم يكون أكبر من صفر',
        undefined,
        'The amount must be above zero',
      );
    const paidOn = new Date(`${dto.paidOn}T00:00:00Z`);
    if (Number.isNaN(paidOn.getTime()) || !paidOn.toISOString().startsWith(dto.paidOn))
      throw badRequest('BAD_DATE', 'التاريخ مش صحيح', undefined, 'That date does not exist');
    if (dto.paidOn > cairoDate(new Date()))
      throw badRequest(
        'FUTURE_DATE',
        'تاريخ الدفعة لسه مجاش',
        undefined,
        'The payment date is in the future',
      );
    if (side === 'customers' && dto.currencyCode !== BASE_CURRENCY)
      throw badRequest(
        'POUNDS_ONLY',
        'حساب العميل بالجنيه بس',
        undefined,
        'Customer accounts are in EGP only',
      );
    const exchangeRate = await this.rateOf(dto);
    const owner = side === 'suppliers' ? { supplierId: partyId } : { customerId: partyId };
    return this.tx.run(async () => {
      const before = await this.accounts.findPayment(dto.id);
      if (before) {
        const same =
          (before.supplierId ?? before.customerId) === partyId && D(before.amount).eq(dto.amount);
        if (!same)
          throw conflict(
            'PAYMENT_EXISTS',
            'الدفعة دي متسجّلة قبل كده',
            undefined,
            'This payment is already recorded',
          );
        return { id: before.id };
      }
      const after = await this.accounts.createPayment({
        id: dto.id,
        ...owner,
        factoryId: dto.factoryId,
        kind: dto.kind,
        method: dto.method,
        currencyCode: dto.currencyCode,
        amount: dto.amount,
        exchangeRate,
        paidOn,
        reference: dto.reference || null,
        note: dto.note || null,
        createdById: userId,
      });
      await this.audit.record({
        action: KEYS[side].pay,
        entityType: 'AccountPayment',
        entityId: after.id,
        factoryId: dto.factoryId,
        before: null,
        after,
      });
      return { id: after.id };
    });
  }

  private async rateOf(dto: CreatePaymentDto): Promise<string> {
    if (dto.currencyCode === BASE_CURRENCY) return '1';
    if (!(await this.currencies.findByCode(dto.currencyCode)))
      throw badRequest('UNKNOWN_CURRENCY', 'العملة دي مش موجودة', undefined, 'No such currency');
    if (!dto.exchangeRate || D(dto.exchangeRate).lte(0))
      throw badRequest(
        'RATE_REQUIRED',
        'اكتب سعر الصرف يوم الدفع',
        undefined,
        'Enter the exchange rate of the day of the payment',
      );
    return dto.exchangeRate;
  }

  /** A payment recorded by mistake is cancelled with a reason; it leaves the balance and stays readable. */
  async cancel(side: AccountSide, id: string, reason: string) {
    const userId = this.ctx.requireUserId();
    return this.tx.run(async () => {
      const before = await this.accounts.findPayment(id);
      if (!before || !(side === 'suppliers' ? before.supplierId : before.customerId))
        throw notFound('الدفعة غير موجودة', 'Payment not found');
      await this.access.require(KEYS[side].pay, { factoryId: before.factoryId });
      await this.switchedOn(side);
      if (!(await this.accounts.cancelPayment(id, userId, reason)))
        throw conflict(
          'ALREADY_CANCELLED',
          'الدفعة ملغية قبل كده',
          undefined,
          'This payment is already cancelled',
        );
      await this.audit.record({
        action: KEYS[side].pay,
        entityType: 'AccountPayment',
        entityId: id,
        factoryId: before.factoryId,
        before,
        after: await this.accounts.findPayment(id),
        reason,
      });
      return { id };
    });
  }
}

function docNoOf({ kind, factoryCode, year, number }: AccountEntry): string | null {
  if (!year || !number) return null;
  // Invoices have one numbering for all factories.
  return kind === 'INVOICE'
    ? formatGlobalDocNo('I', year, number)
    : formatDocNo(factoryCode, kind as never, year, number);
}

/** One balance a currency: they are never added together. A currency that is settled stays, at zero. */
function balancesOf(entries: AccountEntry[]) {
  const sums = new Map<string, { charged: Decimal; paid: Decimal }>();
  for (const e of entries) {
    if (e.amount === null) continue;
    const s = sums.get(e.currencyCode) ?? { charged: D(0), paid: D(0) };
    if (e.kind === 'PAYMENT' || e.kind === 'REFUND') s.paid = s.paid.minus(D(e.amount));
    else s.charged = s.charged.plus(D(e.amount));
    sums.set(e.currencyCode, s);
  }
  return [...sums].map(([currencyCode, s]) => ({
    currencyCode,
    charged: money(s.charged),
    paid: money(s.paid),
    balance: money(s.charged.minus(s.paid)),
  }));
}
