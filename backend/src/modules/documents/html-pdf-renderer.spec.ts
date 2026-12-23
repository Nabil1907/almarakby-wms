import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HtmlPdfRenderer } from './html-pdf-renderer';

const SAMPLES_DIR = join(__dirname, '..', '..', '..', '..', 'docs', 'print-templates', 'samples');
const DOCS = [
  'fabric-receipt',
  'fabric-issue',
  'series-card',
  'finished-receipt',
  'finished-issue',
  'invoice',
  'delivery-note',
  'transfer',
];
const NO_PRICE_DOCS = DOCS.filter((d) => d !== 'invoice' && d !== 'delivery-note');

function sample(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(SAMPLES_DIR, `${name}.json`), 'utf8'));
}

describe('HtmlPdfRenderer', () => {
  const renderer = new HtmlPdfRenderer();

  it.each(DOCS)('renders %s with one sheet per copy and the title/number/copy labels', (name) => {
    const data = sample(name);
    const html = renderer.buildHtml(name, data);
    const copies = ((data.copies as { labelAr: string }[] | undefined) ?? [null]).length;
    expect((html.match(/class="sheet"/g) ?? []).length).toBe(copies);
    const doc = data.doc as { number: string };
    expect(html).toContain(doc.number);
    for (const c of (data.copies as ({ labelAr: string; labelEn: string } | null)[] | undefined) ??
      []) {
      if (c?.labelAr) expect(html).toContain(c.labelAr);
    }
  });

  it('prints an empty-label copy without the corner tag ("صورة - أ. محمد جمال" never appears)', () => {
    const html = renderer.buildHtml('fabric-receipt', sample('fabric-receipt'));
    expect(html).not.toContain('صورة - أ. محمد جمال');
    expect(html).not.toContain('الكعب - أ. محمد جمال');
    expect(html.match(/class="tag"/g) ?? []).toHaveLength(1); // only the labelled copy gets a tag
  });

  it.each(NO_PRICE_DOCS)(
    '%s never contains a price, even though it is not asked for one',
    (name) => {
      const data = sample(name);
      const html = renderer.buildHtml(name, data);
      expect(html).not.toMatch(/unitPrice|pieces.*price/i);
    },
  );

  it('the invoice and delivery-note show prices and the amount in words', () => {
    for (const name of ['invoice', 'delivery-note']) {
      const html = renderer.buildHtml(name, sample(name));
      expect(html).toMatch(/\d/);
      expect(html).toContain('لا غير');
    }
  });

  it('a shirt finished-goods issue shows the 38–68 size columns it was given', () => {
    const data = sample('finished-issue');
    const html = renderer.buildHtml('finished-issue', data);
    for (const size of data.sizes as number[]) expect(html).toContain(`>${size}<`);
  });

  it('pads short tables with empty ruled rows (blank helper)', () => {
    const html = renderer.buildHtml('fabric-receipt', sample('fabric-receipt'));
    expect(html).toContain('class="empty"');
  });

  it('a supplier return totals under the total column, and an unknown length is a dash, never 0', () => {
    const line = {
      itemName: 'صوف',
      code: 'TW-01',
      rolls: [20],
      totalMeters: 20,
      reason: 'لون غلط',
    };
    const render = (l: object) =>
      renderer.buildHtml('supplier-return', {
        ...sample('fabric-issue'),
        lines: [{ ...line, ...l }],
      });
    expect(render({})).toMatch(
      /<td colspan="6" class="label">الإجمالي<\/td>\s*<td class="c num">20<\/td>\s*<td><\/td>/,
    );
    const unknown = render({ rolls: [], totalMeters: 0 });
    expect(unknown).toContain('<b>—</b>');
    expect(unknown).toMatch(/<td class="c num">—<\/td>/);
  });

  // The full pixel-perfect proof (HTML -> real PDF -> rasterized PNG, pixel-diffed against
  // docs/print-templates/preview/png/) is `pnpm print:check` (scripts/print-check.ts); this just
  // checks the real Puppeteer round trip (via render-worker.mjs, a separate node process) produces
  // a well-formed PDF.
  it('renderPdf() drives a real headless Chromium and returns a well-formed PDF', async () => {
    const buf = await renderer.renderPdf('fabric-receipt', sample('fabric-receipt'));
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(1000);
  }, 20000);
});
