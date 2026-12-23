// Standalone ESM script: renders one HTML file to one PDF file via headless Chromium.
//
// Why this is a separate script instead of `import('puppeteer')` inside the Nest process: puppeteer
// is ESM-only, and importing it dynamically from the app's CommonJS build breaks under ts-jest's
// sandboxed VM module registry (a real, reproducible cross-test-file bug — the dynamic import
// callback from one e2e spec file's torn-down realm gets reused by every later file, throwing
// "You are trying to `import` a file after the Jest environment has been torn down" regardless of
// which file is actually running). Running in a fresh `node` process sidesteps that: Node's native
// ESM loader here is never inside Jest's module registry at all. Same approach already proven by
// docs/print-templates/render.js and scripts/print-check.ts.
//
// Usage: node render-worker.mjs <html-file> <pdf-file>
import puppeteer from 'puppeteer';
import { writeFile } from 'node:fs/promises';

const [, , htmlFile, pdfFile] = process.argv;
if (!htmlFile || !pdfFile) {
  console.error('usage: node render-worker.mjs <html-file> <pdf-file>');
  process.exit(1);
}

const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.goto(`file://${htmlFile}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await writeFile(pdfFile, pdf);
} finally {
  await browser.close();
}
