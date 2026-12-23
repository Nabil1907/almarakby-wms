// Renders every template with its sample data to preview/<name>.html and preview/<name>.pdf.
// Usage: node render.js
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
require('./helpers')(Handlebars);
const { chromium } = require('playwright');

const T = path.join(__dirname, 'templates');
Handlebars.registerPartial('header', fs.readFileSync(path.join(T, '_header.hbs'), 'utf8'));
Handlebars.registerPartial('footer', fs.readFileSync(path.join(T, '_footer.hbs'), 'utf8'));
Handlebars.registerPartial('size-table', fs.readFileSync(path.join(T, '_size-table.hbs'), 'utf8'));

const DOCS = ['fabric-receipt', 'fabric-issue', 'series-card', 'finished-receipt', 'finished-issue', 'invoice', 'delivery-note', 'transfer'];

function renderHtml(name) {
  const src = fs.readFileSync(path.join(T, `${name}.hbs`), 'utf8');
  const page = (src.match(/page:\s*(A4 (?:landscape|portrait))/) || [])[1] || 'A4 portrait';
  const tpl = Handlebars.compile(src);
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'samples', `${name}.json`), 'utf8'));
  const copies = data.copies && data.copies.length ? data.copies : [null];
  const sheets = copies.map((copy, i) =>
    `<div class="sheet">${tpl({ ...data, assets: '../assets', copy, copyIndex: i + 1, copyCount: copies.length })}</div>`).join('\n');
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<link rel="stylesheet" href="../templates/_base.css">
<style>@page { size: ${page}; margin: 9mm 10mm; }</style></head><body>${sheets}</body></html>`;
  return { html, landscape: page.includes('landscape') };
}

(async () => {
  fs.mkdirSync(path.join(__dirname, 'preview'), { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  for (const name of DOCS) {
    const { html } = renderHtml(name);
    const file = path.join(__dirname, 'preview', `${name}.html`);
    fs.writeFileSync(file, html);
    const p = await ctx.newPage();
    await p.goto('file://' + file);
    await p.evaluate(() => document.fonts.ready);
    await p.pdf({ path: path.join(__dirname, 'preview', `${name}.pdf`), preferCSSPageSize: true, printBackground: true });
    await p.close();
    console.log('rendered', name);
  }
  await browser.close();
})();
