import { Injectable } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as Handlebars from 'handlebars';
import { registerPrintHelpers } from './print-helpers';

const execFileAsync = promisify(execFile);

export interface PrintCopy {
  labelAr: string;
  labelEn: string;
}

/** Everything a template needs beyond `samples/<name>.json`'s own fields. */
export interface PrintRenderOptions {
  copies?: PrintCopy[];
}

const PRINT_DIR = (() => {
  const candidates = [
    join(__dirname, '..', '..', '..', 'assets', 'print'),
    join(__dirname, '..', '..', '..', '..', 'assets', 'print'),
    join(process.cwd(), 'assets', 'print'),
  ];
  const found = candidates.find((d) => existsSync(join(d, 'templates', '_base.css')));
  if (!found) throw new Error('print templates not found (backend/assets/print)');
  return found;
})();
const TEMPLATES_DIR = join(PRINT_DIR, 'templates');
const RENDER_WORKER = join(PRINT_DIR, 'render-worker.mjs');

/** One `<name>.hbs` + its page orientation, compiled once and reused. */
interface CompiledTemplate {
  render: Handlebars.TemplateDelegate;
  page: 'A4 landscape' | 'A4 portrait';
}

/**
 * Renders the approved print templates (docs/print-templates/, copied verbatim into
 * backend/assets/print/) through Handlebars → HTML → headless Chromium `page.pdf()`. This is the
 * ONLY place that renders these 8 documents; don't re-derive the layout in pdfkit or JSX — if a
 * template needs a change, edit the .hbs/.css file itself.
 *
 * The actual Chromium render happens in a separate `node` process (render-worker.mjs), not an
 * in-process `import('puppeteer')`: puppeteer is ESM-only, and a dynamic import of it from this
 * CommonJS-compiled class breaks under ts-jest's sandboxed VM module registry across e2e spec
 * files (a real, reproducible bug, not a theoretical one — see render-worker.mjs's own comment).
 * A fresh `node` process has Node's native ESM loader and is never inside Jest's registry.
 */
@Injectable()
export class HtmlPdfRenderer {
  private readonly hb = Handlebars.create();
  private readonly compiled = new Map<string, CompiledTemplate>();

  constructor() {
    registerPrintHelpers(this.hb);
    this.hb.registerPartial('header', readFileSync(join(TEMPLATES_DIR, '_header.hbs'), 'utf8'));
    this.hb.registerPartial('footer', readFileSync(join(TEMPLATES_DIR, '_footer.hbs'), 'utf8'));
    this.hb.registerPartial('size-table', readFileSync(join(TEMPLATES_DIR, '_size-table.hbs'), 'utf8'));
  }

  private compile(name: string): CompiledTemplate {
    const cached = this.compiled.get(name);
    if (cached) return cached;
    const src = readFileSync(join(TEMPLATES_DIR, `${name}.hbs`), 'utf8');
    const page = (/page:\s*(A4 (?:landscape|portrait))/.exec(src) || [])[1] as CompiledTemplate['page'] | undefined;
    const entry: CompiledTemplate = { render: this.hb.compile(src), page: page ?? 'A4 portrait' };
    this.compiled.set(name, entry);
    return entry;
  }

  /** Builds the full multi-sheet HTML for a template + its data (one `.sheet` per copy, same as
   *  docs/print-templates/render.js), without touching a browser — used by both `renderPdf` and the
   *  `print:check` proof script so the HTML and the PDF never drift apart. */
  buildHtml(name: string, data: Record<string, unknown>): string {
    const { render, page } = this.compile(name);
    const copies = (data.copies as PrintCopy[] | undefined)?.length ? (data.copies as PrintCopy[]) : [null];
    const sheets = copies
      .map((copy, i) => `<div class="sheet">${render({ ...data, assets: 'assets', copy, copyIndex: i + 1, copyCount: copies.length })}</div>`)
      .join('\n');
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link rel="stylesheet" href="templates/_base.css">
<style>@page { size: ${page}; margin: 9mm 10mm; }</style></head><body>${sheets}</body></html>`;
  }

  /** Renders one document (one page per copy) to a PDF buffer. Writes the HTML to a real file next
   *  to templates/ and assets/ (`page.goto('file://…')` in the worker, same as render.js) —
   *  `page.setContent()` + `<base href>` leaves local `file://` subresources blocked from an
   *  `about:blank` document, so the CSS/fonts/images silently fail to load. */
  async renderPdf(name: string, data: Record<string, unknown>): Promise<Buffer> {
    const html = this.buildHtml(name, data);
    const tmpHtml = join(PRINT_DIR, `.tmp-${randomUUID()}.html`);
    const tmpPdf = join(PRINT_DIR, `.tmp-${randomUUID()}.pdf`);
    writeFileSync(tmpHtml, html);
    try {
      await execFileAsync('node', [RENDER_WORKER, tmpHtml, tmpPdf], { cwd: PRINT_DIR });
      return await readFile(tmpPdf);
    } finally {
      rmSync(tmpHtml, { force: true });
      rmSync(tmpPdf, { force: true });
    }
  }
}
