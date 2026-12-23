import { DocumentPdfService, type SupplierReturnPrintData } from './document-pdf.service';
import { HtmlPdfRenderer } from './html-pdf-renderer';
import type { PrintUnit } from './print-units';

const M: PrintUnit = { code: 'M', nameAr: 'متر', nameEn: 'Meter' };
const YD: PrintUnit = { code: 'YD', nameAr: 'ياردة', nameEn: 'Yard' };

describe('units on the fabric papers', () => {
  const renderer = new HtmlPdfRenderer();
  const service = new DocumentPdfService(renderer);
  let html = '';
  beforeEach(() => {
    jest.spyOn(renderer, 'renderPdf').mockImplementation(async (name, data) => {
      html = renderer.buildHtml(name, data);
      return Buffer.from('');
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const line = (totalMeters: number, unit: PrintUnit) => ({
    itemName: 'صوف',
    code: 'TW-01',
    rolls: [totalMeters],
    totalMeters,
    meters: totalMeters,
    bySize: {},
    unit,
  });
  const PAPERS = {
    'fabric receipt': (l: object[]) => service.renderFabricReceipt(data(l)),
    'fabric issue': (l: object[]) => service.renderFabricIssue(data(l)),
    'supplier return': (l: object[]) =>
      service.renderSupplierReturn(data(l) as unknown as SupplierReturnPrintData),
    transfer: (l: object[]) => service.renderTransfer({ ...data(l), fabricLines: l } as never),
    'series card': (l: object[]) => service.renderSeriesCard(data(l) as never),
  };
  const data = (lines: object[]) =>
    ({
      company: {},
      copies: [],
      sizes: [],
      doc: { number: 'X' },
      lines,
      finishedLines: [],
    }) as never as Parameters<DocumentPdfService['renderFabricReceipt']>[0];

  describe.each(Object.entries(PAPERS))('%s', (_name, print) => {
    it('metres keep the approved headings', async () => {
      await print([line(10, M), line(5, M)]);
      expect(html).toMatch(/المتراج<span class="en">(Roll lengths \(m\)|Meters)</);
      expect(html).toMatch(/<td class="(c )?num">15<\/td>/);
    });

    it('yards are headed as yards, never metres', async () => {
      await print([line(10, YD), line(5, YD)]);
      expect(html).toContain('(ياردة)');
      expect(html).toContain('(Yard)');
      expect(html).not.toMatch(/المتراج|\(m\)|Total m<|>Meters</);
      expect(html).toContain('<div dir="rtl">15</div>');
    });

    it('mixed units show on each line and are totalled apart', async () => {
      await print([line(10, M), line(5, YD), line(7, YD)]);
      expect(html).not.toMatch(/المتراج|\(m\)|Total m<|>Meters</);
      expect(html).toContain('<span dir="rtl">10 متر</span>');
      expect(html).toContain('<span dir="rtl">5 ياردة</span>');
      expect(html).toContain('<div dir="rtl">10 متر</div><div dir="rtl">12 ياردة</div>');
      expect(html).not.toMatch(/>22( |<)/);
    });
  });

  it('a transfer totals as fabric only when it is all in metres', async () => {
    await PAPERS.transfer([line(10, M)]);
    expect(html).toContain('إجمالي القماش');
    await PAPERS.transfer([line(100, { code: 'PC', nameAr: 'قطعة', nameEn: 'Piece' })]);
    expect(html).not.toContain('إجمالي القماش');
  });
});
