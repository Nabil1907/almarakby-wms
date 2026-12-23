import { Injectable } from '@nestjs/common';
import { buildSearchText, normalizeSearch } from '../../common/arabic-search';
import { badRequest, conflict, notFound } from '../../common/errors';
import { type ListQuery } from '../../common/list-query';
import { normalizePhone } from '../../common/phone';
import { RequestContext } from '../../common/request-context';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { PartyRepository, type PartyKind, type PartyRow } from './party.repository';
import { CurrencyRepository } from '../settings/currency.repository';

export type { PartyKind } from './party.repository';
const ENTITY = { customer: 'Customer', supplier: 'Supplier', workshop: 'Workshop' } as const;
const MSG_EN = { customer: 'customer', supplier: 'supplier', workshop: 'workshop' } as const;
const MSG = { customer: 'العميل', supplier: 'المورد', workshop: 'الورشة' } as const;

/** A customer's `code` is the one in its fabric codes (`C…02`); null when it owns no fabric. */
const withFabricCode = (kind: PartyKind, r: PartyRow): PartyRow =>
  kind === 'customer' ? { ...r, fabricCode: r.code } : r;

@Injectable()
export class PartiesService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly parties: PartyRepository,
    private readonly currencies: CurrencyRepository,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  async list(kind: PartyKind, q: ListQuery, filter: Record<string, unknown> = {}) {
    const page = await this.parties.findPage(kind, q, filter);
    return { ...page, items: page.items.map((r) => withFabricCode(kind, r)) };
  }

  async get(kind: PartyKind, id: string) {
    const row = await this.parties.findById(kind, id);
    if (!row) throw notFound(`${MSG[kind]} غير موجود`);
    return withFabricCode(kind, row);
  }

  create(
    kind: PartyKind,
    dto: Record<string, unknown> & {
      force?: boolean;
      nameAr: string;
      phone?: string | null;
      hasCustomerFabric?: boolean;
    },
  ) {
    return this.tx.run(async () => {
      const { force, hasCustomerFabric, ...data } = dto;
      data.phone = this.phone(dto.phone);
      if (kind === 'supplier') await this.assertCurrency(data.currencyCode as string);
      if (kind !== 'workshop' && !force)
        await this.assertNoDuplicates(kind, dto.nameAr, data.phone as string | null);
      if (kind === 'customer' && hasCustomerFabric) data.code = await this.nextFabricCode();
      const after = await this.parties.create(kind, {
        ...data,
        searchText: buildSearchText(dto.nameAr, dto.nameEn as string | null | undefined),
        createdById: this.ctx.userId,
      });
      await this.audit.record({
        action: 'parties.manage',
        entityType: ENTITY[kind],
        entityId: after.id,
        before: null,
        after,
      });
      return after;
    });
  }

  update(
    kind: PartyKind,
    id: string,
    dto: Record<string, unknown> & { force?: boolean; nameAr?: string; phone?: string | null },
  ) {
    return this.tx.run(async () => {
      const before = await this.row(kind, id);
      const { force, ...data } = dto;
      if ('phone' in dto) data.phone = this.phone(dto.phone);
      if (kind === 'supplier' && data.currencyCode && data.currencyCode !== before.currencyCode)
        await this.assertCurrency(data.currencyCode as string);
      const nameChanged =
        dto.nameAr !== undefined && normalizeSearch(dto.nameAr) !== normalizeSearch(before.nameAr);
      const phoneChanged = 'phone' in dto && data.phone !== before.phone;
      if (kind !== 'workshop' && !force && (nameChanged || phoneChanged))
        await this.assertNoDuplicates(
          kind,
          dto.nameAr ?? before.nameAr,
          (data.phone ?? before.phone) as string | null,
          id,
        );
      const after = await this.parties.update(kind, id, {
        ...data,
        searchText: buildSearchText(
          dto.nameAr ?? before.nameAr,
          ('nameEn' in dto ? dto.nameEn : before.nameEn) as string | null,
        ),
      });
      await this.audit.record({
        action: 'parties.manage',
        entityType: ENTITY[kind],
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  /** Next free 2+-digit customer fabric code (01, 02, … growing past 99 like `buildFabricCode`'s parts). */
  private async nextFabricCode(): Promise<string> {
    const codes = await this.parties.findCustomerCodes();
    const max = codes.reduce((m, c) => Math.max(m, Number(c)), 0);
    const next = max + 1;
    return String(next).padStart(2, '0');
  }

  /** Retrofits a fabric code onto an existing customer that doesn't have one yet (Sprint 5 close-out, Step 3). */
  assignFabricCode(id: string) {
    return this.tx.run(async () => {
      const before = await this.row('customer', id);
      if (before.code)
        throw conflict(
          'ALREADY_HAS_CODE',
          'هذا العميل لديه كود قماش بالفعل',
          { code: before.code },
          'This customer already has a fabric code.',
        );
      const code = await this.nextFabricCode();
      const after = await this.parties.setCustomerCode(id, code);
      await this.audit.record({
        action: 'parties.manage',
        entityType: 'Customer',
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  setActive(kind: PartyKind, id: string, isActive: boolean) {
    return this.tx.run(async () => {
      const before = await this.row(kind, id);
      const after = await this.parties.update(kind, id, { isActive });
      await this.audit.record({
        action: 'parties.manage',
        entityType: ENTITY[kind],
        entityId: id,
        before,
        after,
      });
      return after;
    });
  }

  /** Same normalised name or same phone. A warning, not a block: the caller may resend with `force`. */
  async findDuplicates(
    kind: 'customer' | 'supplier',
    nameAr: string,
    phone: string | null,
    exceptId?: string,
  ) {
    // searchText is "<normalised Arabic> <english>", so match on its prefix and compare the Arabic part exactly.
    const n = normalizeSearch(nameAr);

    const rows = await this.parties.findSimilar(kind, n, phone, exceptId);
    return rows
      .filter((r) => r.phone === phone || normalizeSearch(r.nameAr) === n)
      .slice(0, 10)
      .map((r) => ({
        id: r.id,
        nameAr: r.nameAr,
        nameEn: r.nameEn ?? null,
        phone: r.phone,
        isActive: r.isActive,
      }));
  }

  private async assertNoDuplicates(
    kind: 'customer' | 'supplier',
    nameAr: string,
    phone: string | null,
    exceptId?: string,
  ) {
    const duplicates = await this.findDuplicates(kind, nameAr, phone, exceptId);
    if (duplicates.length)
      throw conflict(
        'POSSIBLE_DUPLICATE',
        `يوجد ${MSG[kind]} بنفس الاسم أو رقم الهاتف. هل هو نفس ${MSG[kind]}؟`,
        { duplicates },
        `A ${MSG_EN[kind]} with the same name or phone number exists. Is it the same one?`,
      );
  }

  private phone(value: string | null | undefined): string | null {
    if (value == null || value === '') return null;
    const p = normalizePhone(value);
    if (!p) throw badRequest('INVALID_PHONE', 'رقم الهاتف غير صالح');
    return p;
  }

  private async assertCurrency(code: string) {
    const c = await this.currencies.findByCode(code);
    if (!c?.isActive) throw badRequest('CURRENCY_NOT_FOUND', 'العملة غير موجودة أو موقوفة');
  }

  private async row(kind: PartyKind, id: string) {
    const r = await this.parties.findById(kind, id);
    if (!r) throw notFound(`${MSG[kind]} غير موجود`);
    return r;
  }
}
