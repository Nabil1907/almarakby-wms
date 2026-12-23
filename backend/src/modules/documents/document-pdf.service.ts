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
  pieces: number;
  unitPrice: number;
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
    return this.renderer.renderPdf('invoice', data as unknown as Record<string, unknown>);
  }

  renderDeliveryNote(data: DeliveryNotePrintData): Promise<Buffer> {
    return this.renderer.renderPdf('delivery-note', data as unknown as Record<string, unknown>);
  }

  renderSupplierReturn(data: SupplierReturnPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('supplier-return', {
      ...data,
      ...withUnits(data.lines, (l) => l.totalMeters),
    });
  }

  renderSeriesCard(data: SeriesCardPrintData): Promise<Buffer> {
    return this.renderer.renderPdf('series-card', {
      ...data,
      ...withUnits(data.lines, (l) => l.meters),
    });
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
