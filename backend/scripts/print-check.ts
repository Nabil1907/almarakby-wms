/**
 * Mandatory proof step for the print templates (docs/print-templates/MUST-MATCH-PROMPT.md): renders
 * every sample JSON through the app's own HtmlPdfRenderer (not render.js), saves the PDFs, rasterizes
 * each page to PNG at 100dpi and pixel-diffs it against docs/print-templates/preview/png/<name>-<page>.png.
 * Fails if more than 0.5% of pixels differ on any page.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { HtmlPdfRenderer } from '../src/modules/documents/html-pdf-renderer';

type PixelmatchFn = (
  img1: Uint8Array | Uint8ClampedArray,
  img2: Uint8Array | Uint8ClampedArray,
  output: Uint8Array | Uint8ClampedArray | null,
  width: number,
  height: number,
  options?: { threshold?: number },
) => number;
let pixelmatch: PixelmatchFn;

const PACK_DIR = join(__dirname, '..', '..', 'docs', 'print-templates');
const SAMPLES_DIR = join(PACK_DIR, 'samples');
const PREVIEW_PNG_DIR = join(PACK_DIR, 'preview', 'png');
const FROM_APP_DIR = join(PACK_DIR, 'from-app');
const THRESHOLD = 0.005;

const DOCS = ['fabric-receipt', 'fabric-issue', 'series-card', 'finished-receipt', 'finished-issue', 'invoice', 'delivery-note', 'transfer'];

function pdfToPngs(pdfPath: string, outPrefix: string): string[] {
  execFileSync('pdftoppm', ['-r', '100', '-png', pdfPath, outPrefix]);
  return readdirSync(FROM_APP_DIR)
    .filter((f) => f.startsWith(`${outPrefix.split('/').pop()}-`) && f.endsWith('.png'))
    .sort()
    .map((f) => join(FROM_APP_DIR, f));
}

function diffPercent(a: string, b: string): number {
  const imgA = PNG.sync.read(readFileSync(a));
  const imgB = PNG.sync.read(readFileSync(b));
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(`size mismatch: ${a} is ${imgA.width}x${imgA.height}, ${b} is ${imgB.width}x${imgB.height}`);
  }
  const diff = new PNG({ width: imgA.width, height: imgA.height });
  const diffPixels = pixelmatch(imgA.data, imgB.data, diff.data, imgA.width, imgA.height, { threshold: 0.1 });
  return diffPixels / (imgA.width * imgA.height);
}

async function main() {
  pixelmatch = (await import('pixelmatch')).default as unknown as PixelmatchFn;
  mkdirSync(FROM_APP_DIR, { recursive: true });
  const renderer = new HtmlPdfRenderer();
  let failed = false;
  const results: { name: string; page: number; pct: number; ok: boolean }[] = [];

  for (const name of DOCS) {
    const data = JSON.parse(readFileSync(join(SAMPLES_DIR, `${name}.json`), 'utf8'));
    const pdf = await renderer.renderPdf(name, data);
    const pdfPath = join(FROM_APP_DIR, `${name}.pdf`);
    writeFileSync(pdfPath, pdf);
    const pngs = pdfToPngs(pdfPath, join(FROM_APP_DIR, name));
    for (let i = 0; i < pngs.length; i++) {
      const pageNo = i + 1;
      const previewPng = join(PREVIEW_PNG_DIR, `${name}-${pageNo}.png`);
      if (!existsSync(previewPng)) {
        results.push({ name, page: pageNo, pct: NaN, ok: false });
        continue;
      }
      const pct = diffPercent(pngs[i], previewPng);
      const ok = pct <= THRESHOLD;
      if (!ok) failed = true;
      results.push({ name, page: pageNo, pct, ok });
    }
  }
  console.log('\nprint:check results (threshold 0.5% of pixels):\n');
  for (const r of results) {
    const pctText = Number.isNaN(r.pct) ? 'NO PREVIEW PNG' : `${(r.pct * 100).toFixed(3)}%`;
    console.log(`  ${r.ok ? 'OK  ' : 'FAIL'}  ${r.name}-${r.page}: ${pctText}`);
  }
  console.log();

  if (failed || results.some((r) => Number.isNaN(r.pct))) {
    console.error('print:check: FAILED — see above.');
    process.exit(1);
  }
  console.log('print:check: all pages match within 0.5%.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
