# Task: the printed PDFs must look exactly like the approved templates

The PDFs the app prints today **don't match** the approved designs. This pack is the source of truth. Don't redesign, re-interpret or "port" the layout. Use these files as they are.

## Why it doesn't match today (fix all of these)

1. **The layout must come from the HTML templates, not pdfkit.** pdfkit can't render this CSS (RTL tables, dotted fields, the watermark, the Arabic font shaping). Remove the pdfkit layout code for these documents completely. Render with **headless Chromium** (Puppeteer, already in the stack): Handlebars template → HTML → `page.pdf()`.
2. **Use the files verbatim.** Copy `templates/*.hbs`, `templates/_base.css` and `assets/` into the backend **unchanged**. Don't rewrite them in JSX, React-PDF, pdfmake or code. If you need a change, change the `.hbs`/`.css` file itself and say why in the report.
3. **Same render settings** as `render.js`: each template's first line gives the page (`A4 landscape` / `A4 portrait`); `@page { size: …; margin: 9mm 10mm; }`; `preferCSSPageSize: true`; `printBackground: true`; wait for `document.fonts.ready` before printing.
4. **Fonts and images load locally.** The CSS loads Readex Pro from `assets/fonts/*.woff2` and the images from `assets/`. Use `page.setContent(html, { waitUntil: 'networkidle0' })` with a `<base href="file:///…/print/">`, or inline the fonts and images as base64. If the Arabic falls back to another font, the PDF won't match. Check that the PDF embeds Readex Pro: `pdffonts file.pdf`.
5. **Same helpers.** Port `helpers.js` to TypeScript with the same names and the same output (`fmt`, `money`, `amountWords`, `sizeCell`, `blank`, `times`, and the rest). The empty ruled rows come from `blank`; don't drop them.
6. **Same data shape.** Build each document's data in the exact shape of `samples/<name>.json` (field names, nesting, `copies`, `sizes`, `bySize` keyed by size as a string).

## The proof step (required)

1. Add a script `pnpm print:check` that renders **each sample JSON in this pack through the app's own `DocumentPdfService`** (not through `render.js`), saves the PDFs in `docs/print-templates/from-app/`, turns each page into a PNG at 100 dpi, and compares it with `docs/print-templates/preview/png/<name>-<page>.png` using `pixelmatch`. It fails if more than **0.5%** of the pixels differ on any page. Run it in CI.
2. Then print each of the 8 documents from the **seeded records** (not the samples) and look at each one next to the preview with the Read tool. Data will differ; layout, fonts, header, copy tags, tables, totals and signatures must not.
3. In the report, put each page's pixel-difference percentage, and attach the 8 PDFs from the seeded records.

Don't report "matches" unless `pnpm print:check` passes.

## Reminders from the earlier prompt

- Copies come from `print.copies.<TYPE>`. A copy with an empty label prints **without** the corner tag. Never print "صورة - أ. محمد جمال" or "الكعب - أ. محمد جمال".
- Only `invoice` and `delivery-note` get prices, and only for users with `prices.view`.
- Company name under the logo: `المراكبي`.

All the other details (copies per document, the transfer flow, tests) are in `PRINT-TEMPLATES-PROMPT.md` in this pack.
