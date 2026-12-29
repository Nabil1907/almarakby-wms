import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildSearchText, normalizeSearch } from '../../common/arabic-search';
import { badRequest, conflict, notFound } from '../../common/errors';
import { cleanPicture } from '../../common/pictures';
import { RequestContext } from '../../common/request-context';
import { uploadsDir } from '../../common/uploads';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { CategoryRepository } from '../catalog/category.repository';
import { ItemBaseRepository } from '../catalog/item-base.repository';
import { formatVariantCode, maxVariantNumber } from '../catalog/item-codes';
import { ItemRepository } from '../catalog/item.repository';
import { ItemsService } from '../catalog/items.service';
import { UnitRepository } from '../catalog/unit.repository';
import { PartyRepository } from '../parties/party.repository';
import { ReclassificationService } from '../stock/reclassification/reclassification.service';
import { distance, LOOKS_ALIKE, printOf, type CartelaPrint } from './cartela-print';
import { CartelaRepository } from './cartela.repository';
import type {
  AddItemDto,
  CompleteCartelaDto,
  CreateCartelaDto,
  LinkCartelaDto,
  MatchCartelaDto,
} from './cartelas.dto';

export const MAX_CARTELA_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_SIDE = 900;
/** The base every new card starts under. */
const HOLDING_BASE = { code: 'CRT', nameAr: 'كارتلة', nameEn: 'Swatch card' };

/** One card, however its code is typed: "234 / أ", "٢٣٤/ا". */
export const cartelaKey = (code: string) => normalizeSearch(code).replace(/\s/g, '');

/**
 * الكارتلات. A truck brings rolls sorted by swatch card, before anybody has given the fabric a name. The storekeeper
 * adds the card, with the code written on it and its picture, and receives on it at once; whoever holds
 * `items.complete` says later which fabric it is. The card keeps its code and its picture for good, so the next truck
 * finds it.
 */
@Injectable()
export class CartelasService {
  private readonly logger = new Logger(CartelasService.name);

  constructor(
    private readonly tx: TransactionManager,
    private readonly cartelas: CartelaRepository,
    private readonly items: ItemRepository,
    private readonly bases: ItemBaseRepository,
    private readonly categories: CategoryRepository,
    private readonly units: UnitRepository,
    private readonly parties: PartyRepository,
    private readonly catalog: ItemsService,
    private readonly reclassifications: ReclassificationService,
    private readonly audit: AuditService,
    private readonly ctx: RequestContext,
  ) {}

  list(state: 'waiting' | 'done' = 'waiting') {
    return this.cartelas.findMany(state === 'waiting');
  }

  /** The card with this code, and the cards whose picture looks like this one, the closest first. Only suggestions. */
  async matches(dto: MatchCartelaDto, file?: Buffer) {
    const key = cartelaKey(dto.code ?? '');
    const same = key ? await this.cartelas.findByKey(key) : null;
    if (!file) return { same, similar: [] };
    const print = await printOf(await this.picture(file));
    const close = (await this.cartelas.findPrints(dto.customerId ?? null))
      .map((c) => ({ id: c.id, far: distance(print, c.print as CartelaPrint) }))
      .filter((c) => c.id !== same?.id && c.far <= LOOKS_ALIKE)
      .sort((a, b) => a.far - b.far)
      .slice(0, 3);
    const views = await this.cartelas.findViews(close.map((c) => c.id));
    return { same, similar: close.flatMap((c) => views.find((v) => v.id === c.id) ?? []) };
  }

  async create(dto: CreateCartelaDto, file?: Buffer) {
    const key = cartelaKey(dto.code);
    if (!key) throw badRequest('CARTELA_CODE_REQUIRED', 'اكتب كود الكارتلة');
    const picture = file ? await this.picture(file) : null;
    const print = picture ? await printOf(picture) : null;
    const photoId = picture ? randomUUID() : null;
    if (picture) {
      await mkdir(uploadsDir('cartelas'), { recursive: true });
      await writeFile(this.pathOf(photoId!), picture);
    }
    try {
      return await this.tx.run(async () => {
        const base = await this.holdingBase();
        // One at a time: the lock also keeps two people from adding the same card together.
        await this.bases.lock(base.id);
        if (await this.cartelas.findByKey(key))
          throw conflict(
            'CARTELA_EXISTS',
            `الكارتلة ${dto.code} موجودة قبل كده`,
            undefined,
            `Swatch card ${dto.code} is already there`,
          );
        if (dto.customerId && !(await this.parties.findById('customer', dto.customerId)))
          throw notFound('العميل غير موجود', 'Customer not found');
        const code = formatVariantCode(
          base.code,
          maxVariantNumber(base.code, await this.items.findCodesInBase(base.id)) + 1,
        );
        const item = await this.items.create({
          code,
          baseId: base.id,
          variantNameAr: dto.code,
          variantNameEn: dto.code,
          customerId: dto.customerId ?? null,
          searchText: buildSearchText(HOLDING_BASE.nameAr, HOLDING_BASE.nameEn, code, dto.code),
          createdById: this.ctx.userId,
        });
        const card = await this.cartelas.create({
          code: dto.code,
          key,
          itemId: item.id,
          photoId,
          print: print ?? undefined,
          createdById: this.ctx.requireUserId(),
        });
        await this.audit.record({
          action: 'items.add',
          entityType: 'Item',
          entityId: item.id,
          before: null,
          after: { ...item, cartela: dto.code, photoId },
        });
        return this.cartelas.findView(card.id);
      });
    } catch (e) {
      if (photoId) await this.forget(photoId);
      throw e;
    }
  }

  /** A new item of a base that is there already. */
  async addItem({ baseId, ...dto }: AddItemDto) {
    const item = await this.catalog.create(baseId, dto, 'items.add');
    return (await this.items.findRow(item.id))!;
  }

  /** The card is a fabric the system does not have: its placeholder becomes that item, rolls and papers included. */
  complete(id: string, dto: CompleteCartelaDto) {
    return this.tx.run(async () => {
      const card = await this.waiting(id);
      await this.bases.lock(dto.baseId);
      const [base, own] = await Promise.all([
        this.bases.findWithItems(dto.baseId),
        this.bases.findWithItems(card.item.baseId),
      ]);
      if (!base) throw notFound('الصنف الأساسي غير موجود');
      if (!base.isActive) throw badRequest('BASE_INACTIVE', 'الصنف الأساسي موقوف');
      if (base.id === card.item.baseId)
        throw badRequest(
          'CARTELA_BASE',
          'اختار القماش الحقيقي بتاع الكارتلة',
          undefined,
          'Choose the real fabric of the card',
        );
      if (base.categoryId !== own!.categoryId || base.stockUnitId !== own!.stockUnitId)
        throw badRequest(
          'CARTELA_OTHER_KIND',
          'الكارتلة قماش بالمتر، فلازم صنفها يبقى قماش بالمتر',
          undefined,
          'A swatch card is fabric in metres, so its item must be too',
        );
      if (await this.items.findActiveVariant(base.id, dto.variantNameAr))
        throw badRequest(
          'VARIANT_EXISTS',
          'الصنف ده موجود. اختار «صنف موجود» واربط الكارتلة بيه',
          undefined,
          'This item exists. Link the card to it instead',
        );
      if (dto.code && (await this.items.findByCode(dto.code)))
        throw conflict('CODE_EXISTS', 'كود الصنف مستخدم من قبل');
      const code =
        dto.code ??
        formatVariantCode(
          base.code,
          maxVariantNumber(
            base.code,
            base.items.map((i) => i.code),
          ) + 1,
        );
      const { searchText: _s, ...before } = card.item;
      const after = await this.items.update(card.itemId, {
        baseId: base.id,
        code,
        variantNameAr: dto.variantNameAr,
        variantNameEn: dto.variantNameEn,
        colorHex: dto.colorHex ?? null,
        searchText: buildSearchText(dto.variantNameAr, dto.variantNameEn, code, card.code),
      });
      await this.cartelas.settle(id, card.itemId);
      await this.audit.record({
        action: 'items.complete',
        entityType: 'Item',
        entityId: card.itemId,
        before,
        after,
      });
      return this.cartelas.findView(id);
    });
  }

  /**
   * The card is a fabric the system has. From now on its code and picture lead to that item, and the rolls received on
   * the placeholder move there on reclassification papers, one for each store, which are approved as usual.
   */
  link(id: string, dto: LinkCartelaDto) {
    return this.tx.run(async () => {
      const card = await this.waiting(id);
      const [target, [own]] = await Promise.all([
        this.items.findWithCategory(dto.itemId),
        this.items.findByIdsWithCategory([card.itemId]),
      ]);
      if (!target || target.id === card.itemId) throw notFound('الصنف غير موجود', 'Item not found');
      if (!target.isActive) throw badRequest('ITEM_INACTIVE', 'الصنف موقوف');
      if (target.base.categoryId !== own.base.categoryId)
        throw badRequest(
          'CARTELA_OTHER_KIND',
          'الكارتلة قماش، فلازم صنفها يبقى قماش',
          undefined,
          'A swatch card is fabric, so its item must be too',
        );
      if ((target.customerId ?? null) !== (card.item.customerId ?? null))
        throw badRequest(
          'CARTELA_OTHER_OWNER',
          'صاحب القماش مختلف بين الكارتلة والصنف',
          undefined,
          'The card and the item have different owners',
        );
      if (await this.cartelas.isInOpenReceipt(card.itemId))
        throw conflict(
          'CARTELA_IN_RECEIPT',
          'الكارتلة في إذن استلام لسه ما اتأكدش. أكد الاستلام الأول',
          undefined,
          'The card is in a receipt that is not confirmed yet. Confirm it first',
        );

      const stores = new Map<string, { factoryId: string; rolls: string[] }>();
      for (const r of await this.cartelas.findRolls(card.itemId)) {
        const store = stores.get(r.warehouseId) ?? { factoryId: r.warehouse.factoryId, rolls: [] };
        store.rolls.push(r.id);
        stores.set(r.warehouseId, store);
      }
      const papers: { docNo: string | null; status: string }[] = [];
      for (const [warehouseId, { factoryId, rolls }] of stores) {
        const paper = await this.reclassifications.create({
          factoryId,
          warehouseId,
          lines: rolls.map((rollId) => ({
            fromItemId: card.itemId,
            toItemId: target.id,
            rollId,
            reason: `كارتلة ${card.code}`,
          })),
        });
        papers.push({ docNo: paper.docNo, status: paper.status });
      }

      const { searchText: _s, ...before } = card.item;
      const after = await this.items.update(card.itemId, { isActive: false });
      await this.cartelas.settle(id, target.id);
      await this.items.update(target.id, {
        searchText: `${target.searchText} ${normalizeSearch(card.code)}`,
      });
      await this.audit.record({
        action: 'items.complete',
        entityType: 'Item',
        entityId: card.itemId,
        before,
        after: { ...after, linkedTo: target.code },
      });
      return { ...(await this.cartelas.findView(id)), papers };
    });
  }

  async readPhoto(photoId: string): Promise<Buffer> {
    if (await this.cartelas.isPhotoInUse(photoId)) {
      const content = await readFile(this.pathOf(photoId)).catch(() => null);
      if (content) return content;
    }
    throw notFound('الصورة غير موجودة', 'Picture not found');
  }

  private async waiting(id: string) {
    const card = await this.cartelas.lock(id);
    if (!card) throw notFound('الكارتلة غير موجودة', 'Swatch card not found');
    if (!card.isWaiting)
      throw conflict(
        'CARTELA_DONE',
        'الكارتلة دي اتحدد صنفها خلاص',
        undefined,
        'This card already has its item',
      );
    return card;
  }

  private async holdingBase() {
    const found = await this.bases.findByCode(HOLDING_BASE.code);
    if (found) return found;
    const [category, metre] = await Promise.all([
      this.categories.findByCode('FABRIC'),
      this.units.findByCode('M'),
    ]);
    return this.bases.create({
      ...HOLDING_BASE,
      categoryId: category!.id,
      stockUnitId: metre!.id,
      purchaseUnitId: metre!.id,
      purchaseFactor: '1',
      searchText: buildSearchText(HOLDING_BASE.nameAr, HOLDING_BASE.nameEn, HOLDING_BASE.code),
      createdById: this.ctx.userId,
    });
  }

  private picture(file: Buffer) {
    return cleanPicture(file, {
      width: PHOTO_SIDE,
      height: PHOTO_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  private async forget(photoId: string) {
    await rm(this.pathOf(photoId), { force: true }).catch((e: Error) =>
      this.logger.warn(`Could not remove an unused picture: ${e.message}`),
    );
  }

  private pathOf(photoId: string) {
    return join(uploadsDir('cartelas'), `${photoId}.webp`);
  }
}
