# Task: build the Almarakby WMS design system so every screen matches the approved prototype

The owner already approved the look and flow of every screen through a working HTML prototype. Your job is to rebuild that design inside `frontend/` (React + Vite + Mantine, RTL) as a reusable design system, so every screen in every later sprint looks and behaves like the prototype **without anyone redesigning it**.

**Do not invent a new look.** When this prompt and the prototype disagree, the prototype wins. When the prototype doesn't cover something, follow the closest pattern it does have.

## 0. Reference files

Copy the design pack into the repo as `docs/design/` and read it before writing code:

| File | What it is |
| --- | --- |
| `docs/design/prototype.html` | The approved prototype. Open it in a browser and click "ابدأ ببيانات تجريبية". All the CSS is in its `<style>` tag: **that CSS is the source of truth for colors, sizes, spacing and radii.** |
| `docs/design/screens/*.jpg` | 37 screenshots of every screen, one per file, at 1440×900. |
| `docs/design/screens/INDEX.md` | Which screenshot is which screen and which user it belongs to. |
| `docs/design/screens-guide.pdf` | The same screens with an Arabic description of what each one does. |

For each component you build, open the matching screenshot and the prototype's CSS class, and match them.

---

## 1. Design tokens

Put these in `frontend/src/styles/tokens.css` as CSS variables, and map them into the Mantine theme (`frontend/src/app/theme.ts`). Support light and dark: dark follows the system setting, with a manual override saved per user.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--bg` | `#EEF1F5` | `#0E131C` | Page background |
| `--surface` | `#FFFFFF` | `#161D2A` | Cards, tables, drawers, inputs |
| `--surface2` | `#F3F5F8` | `#1C2433` | Table headers, group rows, drawer footer |
| `--ink` | `#18202E` | `#E7EBF2` | Main text |
| `--muted` | `#5D6779` | `#9AA5B8` | Secondary text, labels |
| `--navy` | `#1F2A44` | `#A9C0F0` | Primary buttons, active tabs, links |
| `--on-navy` | `#FFFFFF` | `#0E131C` | Text on navy |
| `--side` | `#1B2438` | `#0B1019` | Sidebar background |
| `--side-ink` | `#C9D2E3` | `#AEB9CC` | Sidebar text |
| `--tape` | `#C9961F` | `#E6BE55` | Accent: active nav marker, focus ring, "waiting" state |
| `--tape-soft` | `#FBF1D6` | `#3A311A` | Waiting chips background |
| `--ok` | `#257A48` | `#66C28F` | Done, positive quantities |
| `--ok-soft` | `#E1F2E7` | `#163324` | Done chips background |
| `--warn` | `#B3261E` | `#F28C82` | Rejected, shortage, negative quantities, badges |
| `--warn-soft` | `#FBE4E1` | `#3C1E1C` | Warning chips and bad input background |
| `--line` | `#DDE2EA` | `#2A3446` | Borders and dividers |
| `--hover` | `#F5F7FB` | `#1E2738` | Row and button hover |

**Type:** Readex Pro (400, 500, 700), with Segoe UI and Tahoma as fallbacks. Base 16px, line height 1.5. Page title 1.5rem/700, section title 1.1rem/700, table header 0.83rem/500, small text 0.82rem.

**Shape and spacing:** inputs and buttons have a 10px radius, cards and panels 14px, tables 12px, chips are fully round. Buttons and inputs are **at least 44px tall** (36px for the small variant). The users are older and not used to computers, so never go smaller. Page padding is 24px × 28px, and the content is at most 1500px wide.

**Focus:** a 2.5px `--tape` outline on every focusable element. Never remove it.

**Digits:** always Latin (123), never Arabic-Indic (١٢٣). Every number and date goes through `lib/format.ts` (`ar-EG-u-nu-latn`). Numbers in tables use `font-variant-numeric: tabular-nums` and are aligned to the end of the cell.

**Mixed direction:** document numbers, codes, phone numbers and signed quantities are wrapped in an LTR isolate (`<bdi dir="ltr">` or the `<DocNo>` / `<Ltr>` component), so `F1-R-26/4` and `-1.4` never come out reversed.

## 2. The app shell

Match screenshots 02 and 21 and the prototype classes `.app`, `.side`, `.nv`, `.topbar`, `.me`.

- **Sidebar (260px, `--side`)**, on the right because the page is RTL:
  - At the top: the brand, "مخازن المراكبي", with the user's factory, or "كل المصانع", under it.
  - Nav items: an icon, the label, and a red count badge when something is waiting. Separators group the items.
  - The active item has a lighter background and a 3px `--tape` bar on its inline-start edge.
  - At the bottom: the user's avatar, name and role, and a "خروج" button.
- **Top bar (sticky, `--surface`):** the sync status on one side ("● متزامن"), today's date on the other.
- **Under 900px:** the sidebar becomes an off-canvas drawer opened by a ☰ button, with a dim backdrop.
- **The admin portal (`/admin`)** uses the same shell, with its own nav items and the word "الإدارة" under the brand.
- **The nav for each user** comes from their permissions (`usePermission`). The item lists and their order are in section 5.

## 3. Components to build

Build each one in `frontend/src/components/`, and show all of them, in light and dark, on a gallery page at `/dev/ui`. Hide the page in production.

| Component | Prototype class | Screenshot | Notes |
| --- | --- | --- | --- |
| `PageHeader` | `.phead` | 02 | Title, one muted line under it, actions at the end of the row. |
| `KpiRow` / `KpiCard` | `.kpis`, `.kpi` | 02, 08 | Label, big value, small note. Clickable cards get a `--tape` border on hover and go to their page. `tone="hot"` adds a 4px `--tape` bar on the inline-start edge; `tone="warn"` adds one in `--warn`. |
| `FilterToolbar` | `.toolbar`, `.fsearch`, `.fsel` | 08, 28 | A search box with an icon, labeled selects (the small label above the select), and the "⬇ تصدير إكسيل" ghost button pushed to the end. Filters live in the URL query, so a filtered page can be shared. |
| `DataTable` | `.tbl`, `table`, `.count` | 08, 28 | Sticky header in `--surface2`. Click a header to sort (▲/▼). Rows open a drawer on click and on Enter. Numeric columns aligned to the end. Group rows (`.grp`) and a total row (`.sumr`). A "N سجل" count under the table. Max height 70vh, scrolling inside. Built on TanStack Table. |
| `EmptyState` | `.empty` | 36 | A dashed box with a short, friendly Arabic line, like "مافيش حاجة مستنياك دلوقتي". |
| `StatusChip` | `.chip` | 03 | The tones are tape (waiting), navy (in progress), ok (done), warn (rejected or difference), muted (cancelled). The label and tone for every status of every document type come from one map, `lib/statuses.ts`, built from `/meta/enums`. |
| `ItemCell` / `Swatch` | `.cell`, `.sw` | 08, 23 | A 26px rounded square in the item's color, with a diagonal texture for fabrics and linings, and an icon for accessories. Use Tabler icons instead of the prototype's emoji. The name, with the code muted under it. |
| `SideDrawer` | `.drawer`, `.dh`, `.db`, `.df` | 04, 19 | Opens from the inline-end side. 560px, or 760px when `wide`. A header with the title, a status chip and a ✕; a scrolling body; a footer in `--surface2` holding the allowed actions. Esc closes it. Under 600px it takes the full screen. |
| `InfoGrid` | `.info` | 04 | Label and value pairs in an auto-fit grid. |
| `ApproveRejectBar` | `rejectBox()` | 04, 07 | "✓ موافق" (ok) and "رفض" (ghost). Clicking "رفض" swaps the bar for a required reason field with "تأكيد الرفض" and "رجوع". |
| `FormPage` | `.fgrid`, `.fbar` | 16, 22 | A full-page form: a header panel with the main fields, then two columns — the lines on one side, and an `ItemPickerPanel` (380px, sticky) on the other — and a sticky bottom bar with a summary on one side and "إلغاء" / the save button on the other. One column under 1100px. |
| `ItemPickerPanel` | `.picker`, `.prow` | 16, 22 | Search plus a category select, and a list of items with the available quantity and "+ ضيف" (it becomes "✓ مضاف", disabled, once added). |
| `RollInputTable` | `table.inputs` in the receipt form | 22 | Lot, supplier length, measured length, a live difference, and remove. The measured cell turns `--warn-soft` with a `--warn` border when it is less than the supplier length. "+ توب" and "+ 5 أتواب بنفس اللوط" buttons. A summary line with the shortage in red. |
| `RollPicker` | `.rollpick`, `.rp` | 24, 26 | A grid of 140px cards: roll code, lot and location, remaining length, and a "جزئي" mark. A selected card gets a navy border. A warning line appears when the selected rolls are from more than one lot. |
| `QtyInput` | — | 35 | Shows the unit after the field and the live conversion under it ("20 جروس = 2,880 قطعة"). |
| `Timeline` | `.timeline` | 29 | A vertical line with dots, the date muted, the event text linking to its document. |
| `PermissionMatrix` | the users table | 13 | Roles across the top, rows grouped by module, checkbox cells, a read-only column for `owner`. |
| `PaperDocument` | `.paper`, `.pph`, `.signs` | 25 | The printable document: white paper, black text, company header and document number, a meta row, a bordered table, and three signature boxes. Has a print stylesheet. Used for the gate pass and later documents. |
| `Toast` | `#toast` | — | Bottom center, `--navy`, `--warn` for errors, 3 seconds. Use Mantine notifications styled to match. |
| `ConfirmDialog` | — | — | For every destructive action. The confirm button says what it will do ("أيوة، اقفل الحساب"), never just "OK". |

## 4. Patterns every screen follows

- **List pages:** `PageHeader` → optional `KpiRow` → `FilterToolbar` → `DataTable` → the count. Clicking a row opens the `SideDrawer`. See screens 08, 17, 28 and 37.
- **Details live in drawers, not on separate pages.** The page behind keeps its filters and scroll position.
- **Actions** only appear in the drawer footer, and only if the user has the permission *and* the document's status allows it. A user never sees a button that would give them a 403.
- **Creating or executing a document** (a new receipt, a new sale, a delivery, a transfer, receiving a transfer, a count) uses `FormPage`, never a drawer.
- **Dashboard:** greeting with the person's name → `KpiRow` → "مطلوب منك دلوقتي" (task table) → "آخر الحركات". See screens 02, 15, 21, 34 and 36.
- **Prices:** columns and fields for prices and costs are not just hidden. The API doesn't send them, and the component must render nothing in their place (no empty column, no "—").
- **Copy:** short, plain Egyptian Arabic, in the prototype's wording. Reuse its strings for buttons, statuses, empty states and toasts. Put every string in `i18n/ar.ts`; none are hardcoded in components.
- **Loading:** skeleton rows in tables, never a blank page. **Errors:** the Arabic message from the API in a toast, and the form keeps what the user typed.

## 5. Screen map

These are the routes, the permission that shows each one, and the screenshot it must match. In this task, build each route as an empty page that uses the right components with mock data from `docs/design/mock/` (copy the seed data from the prototype's `SEED`). The real data gets wired in the sprint that builds that module.

| Route | Shown with | Matches |
| --- | --- | --- |
| `/login` | public | 01 (the layout; it uses a username and password, not role cards) |
| `/` dashboard | everyone, with different KPIs per role | 02, 15, 21, 34, 36 |
| `/approvals` | `sales.approve` or `transfers.approve` or `counts.approve` or `receipts.decide_shortage` | 03 |
| `/receipts`, `/receipts/new` | `receipts.create` or `receipts.confirm` or `receipts.price` | 06, 22, 23, 33, 35 |
| `/pricing` | `receipts.price` | 17, 18, 19 |
| `/sales`, `/sales/new` | `sales.create` or `sales.approve` | 04, 16 |
| `/deliveries`, `/deliveries/:id` | `sales.deliver` | 24 |
| `/gates` | `gate.print` | 25 |
| `/transfers`, `/transfers/new`, `/transfers/:id/receive` | `transfers.*` | 05, 26, 27 |
| `/counts`, `/counts/new` | `counts.create` or `counts.approve` | 07, 30 |
| `/stock` | `stock.view` (with the grouped view) | 08, 09 |
| `/rolls` | `rolls.view` | 28, 29 |
| `/moves` | `reports.view` or `stock.view` | 37 |
| `/outwork` | `outwork.dispatch` or `reports.view` | 12, 31, 32 |
| `/items` (read-only) | `stock.view` | 11 |
| `/parties` | `parties.manage` | 20 |
| `/admin/users`, `/admin/roles`, `/admin/delegations`, `/admin/audit` | admin keys | 13 (the matrix) |
| `/admin/structure`, `/admin/items`, `/admin/parties`, `/admin/currencies`, `/admin/settings`, `/admin/import` | admin keys | 11, 14 |

The screenshot numbers are in `docs/design/screens/INDEX.md`. The sidebar order for each role follows the prototype's `navItems()` function.

## 6. Acceptance checks

You are done when all of these are true:

1. `/dev/ui` shows every component in section 3, in light and dark, and each one is visually the same as its prototype screenshot at 1440px wide (same colors, sizes, radii and spacing; small font rendering differences are fine).
2. Every route in section 5 exists, uses the shell and the right components with mock data, and is hidden from users who lack its permission.
3. At 390px wide (a phone), the sidebar becomes a drawer, forms stack into one column, drawers go full screen, and nothing scrolls sideways except tables.
4. Every number shows Latin digits, and every document number and code reads left-to-right inside Arabic text.
5. Every interactive element is at least 44px tall (36px for the small variant) and has the `--tape` focus ring.
6. There are no hardcoded colors in components: everything comes from the tokens.
7. `pnpm lint`, `pnpm typecheck` and `pnpm test` pass.

When you finish, reply with: the list of components and their files, a screenshot of `/dev/ui` in light and dark, any place where you had to differ from the prototype and why, and anything you think the later sprints should know about using these components.
