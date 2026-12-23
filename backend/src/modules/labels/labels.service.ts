import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { badRequest, notFound } from '../../common/errors';
import { TransactionManager } from '../../prisma/transaction-manager';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../rbac/access.service';
import { SettingsService } from '../settings/settings.service';
import { LABEL_GENERATOR, type LabelData, type LabelGenerator } from './label.generator';

export const MAX_LABELS = 1000;

const labelRollInclude = {
  warehouse: true,
  item: { include: { base: { include: { stockUnit: true } } } },
} as const;
type LabelRoll = Prisma.RollGetPayload<{ include: typeof labelRollInclude }>;

@Injectable()
export class LabelsService {
  constructor(
    private readonly tx: TransactionManager,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    @Inject(LABEL_GENERATOR) private readonly generator: LabelGenerator,
  ) {}

  get contentType() {
    return this.generator.contentType;
  }
  get extension() {
    return this.generator.extension;
  }

  /** Labels for specific rolls (a reprint, or the scan screen). */
  async forRolls(ids: string[]): Promise<Buffer> {
    const unique = [...new Set(ids)];
    if (unique.length === 0)
      throw badRequest(
        'NO_ROLLS',
        'اختر توبًا واحدًا على الأقل',
        undefined,
        'Pick at least one roll',
      );
    if (unique.length > MAX_LABELS)
      throw badRequest(
        'TOO_MANY_LABELS',
        `الحد الأقصى ${MAX_LABELS} ليبل في الطلب الواحد`,
        undefined,
        `The maximum is ${MAX_LABELS} labels per request`,
      );
    const rolls = await this.tx.client.roll.findMany({
      where: { id: { in: unique } },
      include: this.include(),
      orderBy: { code: 'asc' },
    });
    if (rolls.length !== unique.length) throw notFound('توب غير موجود', 'A roll was not found');
    return this.print(rolls, 'rolls', unique.join(','));
  }

  /** Every roll received by a document (a receipt or an opening balance). */
  async forDocument(documentId: string): Promise<Buffer> {
    const doc = await this.tx.client.document.findUnique({ where: { id: documentId } });
    if (!doc) throw notFound('المستند غير موجود', 'Document not found');
    const rolls = await this.tx.client.roll.findMany({
      where: { receiptDocumentId: documentId },
      include: this.include(),
      orderBy: { code: 'asc' },
    });
    if (rolls.length === 0)
      throw notFound('المستند لا يحتوي على أتواب', 'The document has no rolls');
    if (rolls.length > MAX_LABELS)
      throw badRequest(
        'TOO_MANY_LABELS',
        `الحد الأقصى ${MAX_LABELS} ليبل في الطلب الواحد`,
        undefined,
        `The maximum is ${MAX_LABELS} labels per request`,
      );
    return this.print(rolls, 'document', documentId);
  }

  private include() {
    return labelRollInclude;
  }

  private async print(rolls: LabelRoll[], source: string, ref: string): Promise<Buffer> {
    // `labels.print` in the scope of EACH roll's warehouse: one roll out of scope refuses the whole request.
    const seen = new Set<string>();
    for (const r of rolls) {
      if (seen.has(r.warehouseId)) continue;
      seen.add(r.warehouseId);
      await this.access.require('labels.print', {
        warehouseId: r.warehouseId,
        factoryId: r.warehouse.factoryId,
      });
    }
    const s = await this.settings.getAll();
    const data: LabelData[] = rolls.map((r) => ({
      rollCode: r.code,
      itemCode: r.item.code,
      nameAr: `${r.item.base.nameAr} ${r.item.variantNameAr}`.trim(),
      nameEn: `${r.item.base.nameEn} ${r.item.variantNameEn}`.trim(),
      colorHex: r.item.colorHex,
      lot: r.lot,
      length: r.remainingLength.toString(),
      unit: r.item.base.stockUnit.code,
    }));
    const pdf = await this.generator.generate(data, {
      widthMm: s['labels.widthMm'],
      heightMm: s['labels.heightMm'],
    });
    // One audit row per request, with the roll codes.
    await this.audit.recordStandalone({
      action: 'labels.print',
      entityType: 'Label',
      entityId: ref.length > 200 ? `${ref.slice(0, 197)}...` : ref,
      factoryId: rolls.every((r) => r.warehouse.factoryId === rolls[0].warehouse.factoryId)
        ? rolls[0].warehouse.factoryId
        : null,
      before: null,
      after: { source, count: rolls.length, rollCodes: rolls.map((r) => r.code) },
    });
    return pdf;
  }
}
