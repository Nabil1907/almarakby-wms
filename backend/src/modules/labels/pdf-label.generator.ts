import { Injectable } from '@nestjs/common';
import bwipjs from 'bwip-js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { BrandService } from '../settings/brand.service';
import { hasArabic, splitRuns } from './bidi-text';
import type { LabelData, LabelGenerator, LabelSize } from './label.generator';

/** The shield PNGs' own aspect ratio (width/height), so a fixed 6mm height never distorts them. */
const SHIELD_ASPECT = 564 / 720;

const mm = (v: number) => (v * 72) / 25.4;

function fontsDir(): string {
  const candidates = [join(__dirname, '..', '..', '..', 'assets', 'fonts'), join(__dirname, '..', '..', '..', '..', 'assets', 'fonts'), join(process.cwd(), 'assets', 'fonts')];
  const found = candidates.find((d) => existsSync(join(d, 'NotoSansArabic-Bold.ttf')));
  if (!found) throw new Error('label fonts not found (backend/assets/fonts)');
  return found;
}

/** Code 128 as bar/space module widths (bar first), from bwip-js. */
export function code128Modules(text: string): number[] {
  const raw = bwipjs.raw('code128', text, {}) as { sbs: number[] }[];
  return raw[0].sbs;
}

/** The label: swatch + item code, Arabic name with the English name under it, Code 128 barcode with the code printed under it, lot and length. */
@Injectable()
export class PdfLabelGenerator implements LabelGenerator {
  readonly contentType = 'application/pdf';
  readonly extension = 'pdf';

  constructor(private readonly brand: BrandService) {}

  async generate(labels: LabelData[], size: LabelSize): Promise<Buffer> {
    const dir = fontsDir();
    const { buffer: shield } = await this.brand.getShield('dark');
    const W = mm(size.widthMm);
    const H = mm(size.heightMm);
    // Everything is laid out on a 50 × 30 mm grid and scaled to the chosen size.
    const k = Math.min(size.widthMm / 50, size.heightMm / 30);
    const doc = new PDFDocument({ autoFirstPage: false, info: { Title: 'Roll labels', Producer: 'Almarakby WMS' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.registerFont('ar', join(dir, 'NotoSansArabic-Regular.ttf'));
    doc.registerFont('arB', join(dir, 'NotoSansArabic-Bold.ttf'));
    doc.registerFont('lat', join(dir, 'NotoSans-Regular.ttf'));
    doc.registerFont('latB', join(dir, 'NotoSans-Bold.ttf'));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

    for (const l of labels) {
      doc.addPage({ size: [W, H], margin: 0 });
      const u = (v: number) => mm(v * k);
      const pad = u(1.5);

      // Row 1: colour swatch + item code (left); the shield (right), clear of the barcode below.
      if (l.colorHex && /^#[0-9a-f]{6}$/i.test(l.colorHex)) doc.rect(pad, u(1.3), u(3.2), u(3.2)).fill(l.colorHex);
      doc.fillColor('#000').font('latB').fontSize(7 * k).text(l.itemCode, pad + u(4), u(1.3), { lineBreak: false });
      const shieldH = u(6);
      try {
        doc.image(shield, W - pad - shieldH * SHIELD_ASPECT, u(0.8), { height: shieldH });
      } catch {
        // Corrupt/unreadable logo bytes must never break label printing.
      }

      // Rows 2-3: Arabic name, English name under it (shrunk to fit one line each).
      this.fitLine(doc, l.nameAr, W / 2, u(5), W - 2 * pad, 8 * k, 4.5 * k, true);
      this.fitLine(doc, l.nameEn, W / 2, u(9.2), W - 2 * pad, 6.5 * k, 4 * k, false);

      // Barcode.
      const modules = code128Modules(l.rollCode);
      const quiet = 10;
      const total = modules.reduce((a, b) => a + b, 0) + 2 * quiet;
      const avail = W - 2 * pad;
      const mw = avail / total;
      let x = pad + quiet * mw;
      const top = u(13);
      const bh = u(7.6);
      doc.fillColor('#000');
      modules.forEach((w, i) => {
        if (i % 2 === 0) doc.rect(x, top, w * mw, bh).fill();
        x += w * mw;
      });
      doc.font('latB').fontSize(7.5 * k).text(l.rollCode, 0, top + bh + u(0.6), { width: W, align: 'center', lineBreak: false });

      // Bottom row: lot (left), length with its unit (right).
      const by = u(24.8);
      if (l.lot) doc.font('lat').fontSize(6.5 * k).text(`Lot ${l.lot}`, pad, by + u(0.4), { width: W / 2 - pad, lineBreak: false, ellipsis: true });
      const len = `${Number(l.length)} ${l.unit}`;
      doc.font('latB').fontSize(9 * k).text(len, W / 2, by, { width: W / 2 - pad, align: 'right', lineBreak: false });
    }
    doc.end();
    return done;
  }

  /** One line, centred on `cx`, shrunk until it fits `maxWidth`; Arabic words and Latin runs placed right to left. */
  private fitLine(doc: PDFKit.PDFDocument, text: string, cx: number, y: number, maxWidth: number, size: number, minSize: number, bold: boolean) {
    const fontFor = (rtl: boolean) => (rtl ? (bold ? 'arB' : 'ar') : bold ? 'latB' : 'lat');
    if (!hasArabic(text)) {
      let s = size;
      while (s > minSize && doc.font(fontFor(false)).fontSize(s).widthOfString(text) > maxWidth) s -= 0.25;
      const w = doc.font(fontFor(false)).fontSize(s).widthOfString(text);
      doc.fillColor('#000').text(text, cx - w / 2, y, { lineBreak: false });
      return;
    }
    const runs = splitRuns(text);
    const measure = (s: number) => {
      const widths = runs.map((r) => doc.font(fontFor(r.rtl)).fontSize(s).widthOfString(r.text));
      const gap = doc.font(fontFor(false)).fontSize(s).widthOfString(' ');
      return { widths, gap, total: widths.reduce((a, b) => a + b, 0) + gap * Math.max(runs.length - 1, 0) };
    };
    let s = size;
    while (s > minSize && measure(s).total > maxWidth) s -= 0.25;
    const { widths, gap, total } = measure(s);
    let right = cx + total / 2;
    runs.forEach((r, i) => {
      doc.fillColor('#000').font(fontFor(r.rtl)).fontSize(s).text(r.text, right - widths[i], y, { lineBreak: false });
      right -= widths[i] + gap;
    });
  }
}
