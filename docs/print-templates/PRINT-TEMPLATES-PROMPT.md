# Task: use the approved print templates for every printed document

This pack holds the final designs of the factory's printed documents. They replace the layouts built so far. Do this after Sprint 5 Part 1, or inside it if `DocumentPdfService` already exists.

## What's in the pack

| Path | What it is |
| --- | --- |
| `templates/_base.css` | One stylesheet for all documents (fonts, header, meta fields, tables, totals, signatures, footer, watermark) |
| `templates/_header.hbs`, `_footer.hbs`, `_size-table.hbs` | Shared partials |
| `templates/*.hbs` | 8 documents: `fabric-receipt` (إذن إضافة), `fabric-issue` (إذن صرف), `series-card` (كارت السري), `finished-receipt` (إذن استلام بضاعة), `finished-issue` (إذن صرف بضاعة), `invoice` (فاتورة بيع), `delivery-note` (إذن تسليم بضاعة), `transfer` (إذن تحويل) |
| `helpers.js` | The Handlebars helpers, including `amountWords` (Arabic amount in words: "مائة وسبعة عشر ألف وستمائة جنيه مصري لا غير") |
| `samples/*.json` | The data shape each template expects, with realistic values |
| `assets/` | `shield.png`, `wordmark.png` (cut from the ELMARAKBY logo) and the Readex Pro fonts |
| `render.js` | Renders every sample to HTML and PDF with Playwright; use it as the reference output |
| `preview/*.pdf` | The approved look. Your output must match it |

## What to do

1. Copy `templates/` and `assets/` into `backend/src/modules/documents/print/` (or wherever `DocumentPdfService` keeps its templates). Fonts and images are served or inlined locally; nothing loads from the internet.
2. Port `helpers.js` to TypeScript and register the helpers in `DocumentPdfService`. Keep `amountWords` as its own tested function in `backend/src/common/amount-words.ts`.
3. Each template's first line says its page: `{{!-- page: A4 landscape --}}` or `A4 portrait`. Read it and pass it to Puppeteer (`preferCSSPageSize: true`, `printBackground: true`).
4. **Copies:** render the template once per entry in `print.copies.<TYPE>`, each as a `.sheet`, passing `copy` (`labelAr`, `labelEn`), `copyIndex` and `copyCount`. Defaults (editable in `/admin/settings`):
   - Fabric receipt and fabric issue: "الأصل - المخزن / Original - Warehouse", and a second copy (for Mr. Mohamed Gamal) **with no label**.
   - Finished goods receipt: "الأصل - المخزن النهائي", "صورة - القص".
   - Finished goods issue: "الأصل - المخزن النهائي", and a second copy (the stub for Mr. Mohamed Gamal) **with no label**.
   - A copy whose `labelAr` is empty prints without the corner tag. Never print "صورة - أ. محمد جمال" or "الكعب - أ. محمد جمال" on any document.
   - Invoice: "الأصل - العميل", "صورة - الحسابات".
   - Delivery note: "الأصل - الحسابات", "صورة - العميل".
   - Transfer: "الأصل - المخزن المحوِّل / Original - Sending store", "صورة - المخزن المستلم / Copy - Receiving store".
   - Series card: one copy, no label.
5. Build each document's data in the exact shape of its sample file, from the real records: system number, paper serial number, party names (Arabic), fabric codes with the owner label ("عميل: …" / "مصنع: تركي"), roll lengths, size grids from the item's `SizeGrid` (so shirt documents show 38–68), `printedBy` and `printedAt`. `company.legalNameAr` and `company.addressAr` come from settings. Set the defaults: `company.legalNameAr = "المراكبي"`, `company.legalNameEn = "ELMARAKBY"`, `company.addressAr = "مصنع الوراق · مصنع شبرا"`.
6. **Prices:** only `invoice` and `delivery-note` have price fields, and only users with `prices.view` can print them. The other six templates never receive a price, even if one exists on the record.
7. **Transfer (إذن تحويل):** one document can carry fabric lines (by roll) and finished lines (by size); each table prints only if it has lines. It's printed by the sending store when the goods leave (stock goes to transit), and the "المستلم فعلًا / Received" column is filled by hand by the receiving store. The receiving store then confirms in the system with the actual quantities; any difference is recorded against the transfer and sent for review. If the transfer flow doesn't exist yet, install the template now and wire it when the flow is built (Sprint 6).
8. Remove the old templates and the old AD / ADAM'S assets.
9. The printed PDF is attached to the document and the print is audited (who, when, which copies).

## Tests

- `amountWords`: 0, 1, 2, 11, 21, 100, 250, 1000, 2000, 3500, 12500, 117600, 99999.50, 1234567, against the expected Arabic text.
- Each of the 8 documents renders from its sample with the right number of pages (one per copy), and its text contains the title, the number and the copy labels.
- The six no-price documents (everything except the invoice and the delivery note) contain no price in their HTML even when the record has prices.
- A shirt finished-goods issue shows the 38–68 columns.

## Acceptance

Printing each document from the app gives the same look as `preview/*.pdf`: the ELMARAKBY logo, the red document number, the copy label in the corner, the dotted fields, the ruled table with empty rows, the totals, and the signature lines.
