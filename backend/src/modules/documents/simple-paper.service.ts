import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { cairoDateTime } from '../../common/cairo-time';
import { fabricOwnerLabel } from '../../common/fabric-code';
import { RequestContext } from '../../common/request-context';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import type { ItemWithBase } from '../stock/stock-view';
import { UserRepository } from '../users/user.repository';
import { HtmlPdfRenderer } from './html-pdf-renderer';
import { parseCopies } from './print-copies';
import { fmtNum } from './print-helpers';

export interface PaperCell {
  text: string;
  sub?: string;
}
export interface SimplePaper {
  /** What was printed, for the activity log. */
  audit: { action: string; entityType: string; entityId: string };
  factory: { id: string; nameAr: string; addressAr: string | null };
  /** The setting holding the copies; one unlabelled copy without it. */
  copies?: 'print.copies.FABRIC_ISSUE';
  doc: {
    titleAr: string;
    titleEn: string;
    number: string;
    facts: { label: string; value: string }[];
    signs: { who: string; name?: string }[];
    notes?: string | null;
  };
  columns: { ar: string; en: string }[];
  rows: PaperCell[][];
}

type MovedLine = {
  qtyActual: Decimal.Value | null;
  rolls: {
    actualLength: Decimal.Value | null;
    roll: { code: string; remainingLength: Decimal.Value } | null;
  }[];
};
/** What a line moved: the recorded lengths, or the whole roll while the paper still waits. */
export const movedQty = (l: MovedLine) =>
  l.rolls.length
    ? l.rolls.reduce(
        (s, r) => s.plus(r.actualLength ?? r.roll?.remainingLength ?? 0),
        new Decimal(0),
      )
    : new Decimal(l.qtyActual ?? 0);
/** Older papers have no roll length: a dash, never a false zero. */
export const qtyCell = (qty: Decimal.Value, unit: string): PaperCell => ({
  text: new Decimal(qty).isZero() ? '—' : `${fmtNum(Number(qty), 3)} ${unit}`,
});
export const rollsCell = (l: MovedLine): PaperCell => ({
  text: l.rolls.flatMap((r) => r.roll?.code ?? []).join(' / ') || '—',
});
export const itemCell = (item: ItemWithBase): PaperCell => ({
  text: `${item.base.nameAr} ${item.variantNameAr}`,
  sub: [item.code, fabricOwnerLabel(item)].filter(Boolean).join(' · '),
});

/** Prints a paper that has no approved form of its own, in one plain layout. The caller checks who may see it. */
@Injectable()
export class SimplePaperService {
  constructor(
    private readonly renderer: HtmlPdfRenderer,
    private readonly settings: SettingsService,
    private readonly users: UserRepository,
    private readonly ctx: RequestContext,
    private readonly audit: AuditService,
  ) {}

  async print({ audit, factory, copies, ...paper }: SimplePaper): Promise<Buffer> {
    const settings = await this.settings.getAll();
    const printedBy = await this.users.findArabicName(this.ctx.requireUserId());
    await this.audit.recordStandalone({
      ...audit,
      factoryId: factory.id,
      before: null,
      after: { pdf: true },
    });
    return this.renderer.renderPdf('simple-paper', {
      ...paper,
      company: {
        legalNameAr: settings['company.legalNameAr'],
        addressAr: factory.addressAr ?? factory.nameAr,
      },
      printedBy: printedBy ?? '',
      printedAt: cairoDateTime(new Date()),
      ...(copies ? { copies: parseCopies(settings[copies]) } : {}),
    });
  }
}
