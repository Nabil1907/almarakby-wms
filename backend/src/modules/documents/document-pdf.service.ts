import { Injectable } from '@nestjs/common';
import { HtmlPdfRenderer, type PrintCopy } from './html-pdf-renderer';
import { withUnits, type PrintUnit } from './print-units';

export interface PrintCompany {
  legalNameAr: string;
  addressAr: string;
}

/** A fabric line, in the exact shape samples/fabric-receipt.json and fabric-issue.json use. */
export interface FabricPrintLine {
  itemName: string;
  /** "عميل: عميل تجريبي" or "مصنع: تركي" — never ambiguous which `C…` code means what. */
  owner?: string;
  design?: string | null;
  color?: string | null;
  code: string;
  rolls: number[];
  /** In `unit` (metres when there is none). */
  totalMeters: number;
  unit?: PrintUnit;
  notes?: string;
}

export interface FabricReceiptPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    number: string;
    paperSerialNo?: string | null;
    date: string;
    isCustomer: boolean;
    partyName: string;
    supplierDeliveryNo?: string | null;
    warehouse: string;
    deliveredBy?: string | null;
    receivedBy?: string | null;
    approvedBy?: string | null;
    notes?: string | null;
  };
  lines: FabricPrintLine[];
}

/** A priced line, in the exact shape samples/invoice.json and delivery-note.json use. */
export interface PricedPrintLine {
  code: string;
  itemName: string;
  colorName?: string | null;
  /** In `unit`; pieces when there is none. */
  pieces: number;
  unitPrice: number;
  /** As recorded: a metre price times metres has to be rounded, and the paper must say the same as the invoice. */
  lineTotal?: number;
  unit?: PrintUnit;
}

export interface InvoicePrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    number: string;
    date: string;
    customer: string;
    issueNo?: string | null;
    orderNo?: string | null;
    sets?: string | null;
    discount?: number | null;
  };
  lines: PricedPrintLine[];
}

export interface DeliveryNotePrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    number: string;
    date: string;
    customer: string;
    invoiceNo: string;
    issueNo?: string | null;
  };
  lines: PricedPrintLine[];
}

/** A fabric line with a per-line reason, for supplier-return.hbs (not part of the approved pack —
 *  see that template's own header comment). */
export interface ReasonedFabricLine extends FabricPrintLine {
  reason?: string | null;
}

export interface SupplierReturnPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    number: string;
    date: string;
    partyName: string;
    relatedDocNo?: string | null;
    warehouse: string;
    issuedBy?: string | null;
    approvedBy?: string | null;
    notes?: string | null;
  };
  lines: ReasonedFabricLine[];
}

/** Customer returns and scrap notes. */
export interface GoodsNotePrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    titleAr: string;
    titleEn: string;
    number: string;
    date: string;
    warehouse: string;
    customer?: string | null;
    issueNo?: string | null;
    waiting: boolean;
    writtenBy: string;
    otherParty: string;
    approvedBy?: string | null;
    notes?: string | null;
  };
  lines: {
    itemName: string;
    owner?: string;
    code: string;
    color?: string;
    rolls: string[];
    quantity: number;
    unit: PrintUnit;
    reason: string | null;
  }[];
}

/** A row of the count sheet: a roll, or an item counted by quantity. */
export interface CountPrintLine {
  itemName: string;
  owner?: string;
  code: string;
  unit: string;
  roll?: string;
  lot?: string | null;
  location?: string;
  found?: string | null;
  counted: number | null;
  system: string | null;
  difference: string | null;
}

export interface CountPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  doc: {
    number: string;
    date: string;
    warehouse: string;
    category: string;
    round: number;
    seesSystem: boolean;
    hasRolls: boolean;
    countedBy: string;
    approvedBy?: string | null;
    notes?: string | null;
  };
  lines: CountPrintLine[];
}

/** A finished-goods line broken down by size, in the exact shape `_size-table.hbs` expects
 *  (samples/finished-receipt.json, finished-issue.json, transfer.json's `finishedLines`). */
export interface SizedPrintLine {
  itemName: string;
  colorName?: string | null;
  code: string;
  bySize: Record<string, number>;
}

/** كارت السري: the cutting plan for one series — fabrics, meters and planned pieces by size. One
 *  sheet, no copies (series-card.hbs). */
export interface SeriesCardPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  sizes: string[];
  doc: {
    number: string;
    seriesNo: string;
    factory: string;
    date: string;
    model: string;
    customer?: string | null;
    cuttingBy?: string | null;
    storeBy?: string | null;
    approvedBy?: string | null;
  };
  lines: {
    code: string;
    design?: string | null;
    color?: string | null;
    hex?: string | null;
    meters: number;
    unit?: PrintUnit;
    bySize: Record<string, number>;
  }[];
}

export interface FinishedReceiptPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  sizes: string[];
  doc: {
    number: string;
    paperSerialNo?: string | null;
    date: string;
    source: string;
    seriesNo: string;
    warehouse: string;
    deliveredBy?: string | null;
    receivedBy?: string | null;
    approvedBy?: string | null;
    notes?: string | null;
  };
  lines: SizedPrintLine[];
}

export interface FinishedIssuePrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  sizes: string[];
  doc: {
    number: string;
    paperSerialNo?: string | null;
    date: string;
    customer: string;
    orderNo: string;
    batch: string;
    sets?: string | null;
    warehouse: string;
    invoiceNo?: string | null;
    remaining?: string | null;
    issuedBy?: string | null;
    receivedBy?: string | null;
  };
  lines: SizedPrintLine[];
}

export interface TransferPrintData {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
  sizes: string[];
  doc: {
    number: string;
    paperSerialNo?: string | null;
    date: string;
    from: string;
    to: string;
    seriesNo?: string | null;
    driver?: string | null;
    vehicle?: string | null;
    reason?: string | null;
    sentBy?: string | null;
    receivedBy?: string | null;
    notes?: string | null;
  };
  fabricLines: FabricPrintLine[];
  finishedLines: SizedPrintLine[];
}

interface ProductionPaper {
  company: PrintCompany;
  printedBy: string;
  printedAt: string;
  copies: PrintCopy[];
}

/** كارت التشغيل: a page for each size. What is null or missing is left empty, to be written by hand. */
/** كروت المسح: a sheet for each model, with a card for each of its parts. */
export interface ScanCardsPrintData {
  seriesNo: string;
  factory: string;
  customer: string;
  printedAt: string;
  models: {
    model: string;
    cards: {
      part: string;
      code: string;
      /** An SVG of the square code. */
      qr: string;
      countLabel: string;
      sizes: { size: string; qty: number }[];
      total: number;
    }[];
  }[];
}

export interface ProductionCardPrintData extends ProductionPaper {
  /** An SVG of the series number, for the scanners. */
  barcode: string;
  doc: {
    number: string;
    seriesNo: string;
    factory: string;
    model: string;
    customer: string;
  };
  pages: {
    size: string;
    planned: number;
    stages: {
      ordinal: string;
      name: string;
      lines: {
        part: string;
        count: number | null;
        received: string | null;
        delivered: string | null;
        partial: boolean;
        returned: boolean;
        supervisor?: string;
        notes: string;
      }[];
    }[];
  }[];
}

/** الإنتاج الأسبوعي: a table for each part, a row for each machine and series. */
export interface ProductionWeeklyPrintData extends ProductionPaper {
  sizes: string[];
  /** One table alone has room for taller rows. */
  tall: boolean;
  doc: { titleAr: string; number: string; from: string; to: string; factory: string };
  tables: {
    title: string;
    titleEn: string;
    total: number | null;
    rows: {
      no: number | null;
      step: string;
      machine: string;
      workers: string[];
      series: string | null;
      bySize: Record<string, number>;
    }[];
  }[];
}

type WagePaper = Omit<ProductionPaper, 'copies'>;

/** كشف قبض الصنايعية: a row for each craftsman. The amounts are written already. */
export interface WageListPrintData extends WagePaper {
  doc: {
    titleAr: string;
    number: string;
    from: string;
    to: string;
    payday: string;
    factory: string;
  };
  rows: {
    name: string;
    stations: string;
    pieces: number;
    pay: string | null;
    owed: string | null;
    taken: string;
    parts: { label: string; amount: string }[];
    net: string | null;
    note: string | null;
  }[];
  totals: { pieces: string; pay: string; taken: string; net: string; people: number };
}

interface WageLine {
  weekday: string;
  day: string;
  corrects: string | null;
}
/** كشف حساب صنايعي: the work, the money taken, what is behind "from before", and the sum. */
export interface WageStatementPrintData extends WagePaper {
  doc: {
    titleAr: string;
    number: string;
    worker: string;
    stations: string;
    from: string;
    to: string;
    factory: string;
    note: string | null;
    paidBy: string;
  };
  tables: {
    title: string;
    work?: (WageLine & {
      step: string;
      seriesNo: string;
      qty: number;
      price: string | null;
      amount: string | null;
    })[];
    workTotal?: { pieces: number; pay: string | null };
    money?: (WageLine & { kind: string; amount: string })[];
    empty?: string | null;
  }[];
  sum: { label: string; amount: string }[];
}

/** Finished goods keep the approved wording (pieces); fabric names its unit on every line. */
function pricedLines(lines: PricedPrintLine[]) {
  if (!lines.some((l) => l.unit)) return { lines };
  const { units } = withUnits(lines, (l) => l.pieces);
  return {
    lines: lines.map((l) => ({ ...l, unitLabel: l.unit?.nameAr ?? 'قطعة' })),
    // Metres alone have no `units`: they are the default of the fabric papers, not of this one.
    units: units ?? { totals: [{ qty: lines.reduce((s, l) => s + l.pieces, 0) }] },
  };
}

/**
 * Renders the approved paper-form documents. Thin typed wrappers around HtmlPdfRenderer, which does
 * the actual Handlebars → HTML → Puppeteer `page.pdf()` work from the verbatim templates in
 * backend/assets/print/ (copied from docs/print-templates/). Never pass a price into a fabric
 * document — only invoice/delivery-note carry prices, and only for `prices.view` callers.
 */
@Injectable()
export class DocumentPdfService {
  constructor(private readonly renderer: HtmlPdfRenderer) {}

  renderFabricReceipt(data: FabricReceiptPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('fabric-receipt', {
      ...data,
      ...withUnits(data.lines, (l) => l.totalMeters),
    });
  }

  renderFabricIssue(
    data: FabricReceiptPrintData & {
      doc: {
        destination?: string;
        workOrderNo?: string | null;
        recipientDocNo?: string | null;
        issuedBy?: string | null;
      };
    },
  ): Promise<Buffer> {
    return this.renderer.renderPdf('fabric-issue', {
      ...data,
      ...withUnits(data.lines, (l) => l.totalMeters),
    });
  }

  renderInvoice(data: InvoicePrintData): Promise<Buffer> {
    return this.renderer.renderPdf('invoice', { ...data, ...pricedLines(data.lines) });
  }

  renderDeliveryNote(data: DeliveryNotePrintData): Promise<Buffer> {
    return this.renderer.renderPdf('delivery-note', { ...data, ...pricedLines(data.lines) });
  }

  renderSupplierReturn(data: SupplierReturnPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('supplier-return', {
      ...data,
      ...withUnits(data.lines, (l) => l.totalMeters),
    });
  }

  renderGoodsNote(data: GoodsNotePrintData): Promise<Buffer> {
    return this.renderer.renderPdf('goods-note', data as unknown as Record<string, unknown>);
  }

  renderCount(data: CountPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('count', data as unknown as Record<string, unknown>);
  }

  renderSeriesCard(data: SeriesCardPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('series-card', {
      ...data,
      ...withUnits(data.lines, (l) => l.meters),
    });
  }

  renderProductionCard(data: ProductionCardPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('production-card', data as unknown as Record<string, unknown>);
  }

  renderScanCards(data: ScanCardsPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('scan-card', data as unknown as Record<string, unknown>);
  }

  renderProductionWeekly(data: ProductionWeeklyPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('production-weekly', data as unknown as Record<string, unknown>);
  }

  renderWageList(data: WageListPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('wage-list', data as unknown as Record<string, unknown>);
  }

  renderWageStatement(data: WageStatementPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('wage-statement', data as unknown as Record<string, unknown>);
  }

  renderFinishedReceipt(data: FinishedReceiptPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('finished-receipt', data as unknown as Record<string, unknown>);
  }

  renderFinishedIssue(data: FinishedIssuePrintData): Promise<Buffer> {
    return this.renderer.renderPdf('finished-issue', data as unknown as Record<string, unknown>);
  }

  renderTransfer(data: TransferPrintData): Promise<Buffer> {
    const fabric = withUnits(data.fabricLines, (l) => l.totalMeters);
    return this.renderer.renderPdf('transfer', {
      ...data,
      fabricLines: fabric.lines,
      fabricUnits: fabric.units,
    });
  }
}
