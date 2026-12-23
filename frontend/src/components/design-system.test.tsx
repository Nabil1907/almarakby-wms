import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { applyThemeMode, readThemeMode } from '../lib/theme-mode';
import { OPS_NAV, visibleNav, type NavItem } from '../lib/nav';
import type { MyPermission } from '../lib/permissions';
import { buildStatusMap } from '../lib/statuses';
import { DataTable, type Col } from './data-table';
import { DocNo } from './doc-no';
import { QtyInput, convertQty } from './qty-input';
import { RollInputTable, rollDiff } from './roll-input-table';

describe('QtyInput conversion', () => {
  it('20 gross × 144 = 2,880 pieces, exactly', () => {
    expect(convertQty('20', 144)?.toString()).toBe('2880');
    expect(convertQty('3', 24)?.toString()).toBe('72');
    expect(convertQty('0.1', 3)?.toString()).toBe('0.3'); // no float noise
    expect(convertQty('', 144)).toBeNull();
    expect(convertQty('abc', 144)).toBeNull();
  });

  it('shows the unit and the live conversion with Latin digits', () => {
    render(
      <QtyInput value="20" onChange={() => undefined} unit="جروس" stockUnit="قطعة" factor={144} />,
    );
    expect(screen.getByText('جروس')).toBeInTheDocument();
    expect(screen.getByText('20 جروس = 2,880 قطعة')).toBeInTheDocument();
  });

  it('shows no conversion when the factor is 1', () => {
    render(
      <QtyInput value="20" onChange={() => undefined} unit="متر" stockUnit="متر" factor={1} />,
    );
    expect(document.querySelector('[data-conversion]')).toBeNull();
  });
});

describe('DocNo', () => {
  it('is an LTR isolate, so F1-R-26/4 never comes out reversed', () => {
    render(
      <p>
        إذن <DocNo no="F1-R-26/4" />
      </p>,
    );
    const el = screen.getByText('F1-R-26/4');
    expect(el.tagName).toBe('BDI');
    expect(el).toHaveAttribute('dir', 'ltr');
  });
});

describe('status map', () => {
  it('takes labels from /meta/enums and falls back to the built-ins', () => {
    const map = buildStatusMap({
      documentStatuses: { SALE: [{ value: 'APPROVED', labelAr: 'معتمد (من الخادم)' }] },
    });
    expect(map('SALE', 'APPROVED')).toEqual({ label: 'معتمد (من الخادم)', tone: 'navy' });
    expect(map('SALE', 'PENDING_APPROVAL').tone).toBe('tape');
    expect(map('RECEIPT', 'POSTED')).toEqual({ label: 'اتسجل', tone: 'ok' });
    expect(map(undefined, 'REJECTED').tone).toBe('warn');
    expect(map(undefined, 'CANCELLED').tone).toBe('muted');
    expect(map(undefined, 'UNKNOWN_X')).toEqual({ label: 'UNKNOWN_X', tone: 'muted' });
  });
});

describe('navigation by permission', () => {
  const grant = (...keys: string[]): MyPermission[] =>
    keys.map((key) => ({ key, scopes: [{ type: 'ALL' }], viaDelegation: false }));
  const labels = (perms: MyPermission[]) =>
    visibleNav(OPS_NAV, perms)
      .filter((e): e is NavItem => e !== 'sep')
      .map((e) => e.key);

  it('a keeper sees only what their permissions allow', () => {
    expect(labels(grant('stock.view', 'rolls.view', 'receipts.create', 'counts.create'))).toEqual([
      'dash',
      'approvals',
      'receipts',
      'stock',
      'rolls',
      'moves',
      'counts',
      'items',
    ]);
  });

  it('everybody has the page of what waits for them; nobody sees pricing without receipts.price', () => {
    expect(labels(grant('series.reconcile'))).toContain('approvals');
    expect(labels(grant('stock.view'))).toContain('approvals');
    expect(labels(grant('series.reconcile', 'stock.view'))).not.toContain('pricing');
    expect(labels(grant('receipts.price'))).toContain('pricing');
  });

  it('separators never lead, trail or double', () => {
    for (const perms of [
      grant(),
      grant('stock.view'),
      grant('parties.manage'),
      grant('series.reconcile', 'parties.manage'),
    ]) {
      const out = visibleNav(OPS_NAV, perms);
      expect(out[0]).not.toBe('sep');
      expect(out[out.length - 1]).not.toBe('sep');
      out.forEach((e, i) => e === 'sep' && expect(out[i - 1]).not.toBe('sep'));
    }
  });
});

describe('DataTable', () => {
  interface Row {
    id: string;
    name: string;
    qty: number;
  }
  const rows: Row[] = [
    { id: 'a', name: 'ب', qty: 30 },
    { id: 'b', name: 'أ', qty: 5 },
    { id: 'c', name: 'ج', qty: 12 },
  ];
  const cols: Col<Row>[] = [
    { id: 'name', header: 'الاسم', cell: (r) => r.name, sortValue: (r) => r.name },
    { id: 'qty', header: 'الكمية', num: true, cell: (r) => String(r.qty), sortValue: (r) => r.qty },
  ];
  const order = () =>
    within(screen.getAllByRole('rowgroup')[1])
      .getAllByRole('row')
      .map((r) => r.querySelectorAll('td')[1]?.textContent);

  it('sorts numerically when a header is clicked, then reverses, and opens rows with Enter', () => {
    const onOpen = vi.fn();
    render(<DataTable columns={cols} rows={rows} rowKey={(r) => r.id} onOpen={onOpen} />);
    expect(order()).toEqual(['30', '5', '12']);
    fireEvent.click(screen.getByText('الكمية'));
    expect(order()).toEqual(['5', '12', '30']);
    fireEvent.click(screen.getByText('الكمية'));
    expect(order()).toEqual(['30', '12', '5']);
    const first = within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row')[0];
    fireEvent.keyDown(first, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
    expect(screen.getByText('3 سجل')).toBeInTheDocument();
  });

  it('shows skeleton rows while loading and a total row', () => {
    const { container, rerender } = render(
      <DataTable columns={cols} rows={[]} rowKey={(r) => r.id} loading />,
    );
    expect(container.querySelectorAll('.ds-skel').length).toBeGreaterThan(0);
    rerender(<DataTable columns={cols} rows={rows} rowKey={(r) => r.id} totals={{ name: 'Σ' }} />);
    expect(container.querySelector('tr.sumr')).not.toBeNull();
  });
});

describe('RollInputTable', () => {
  it('flags a measured length below the supplier length and shows the shortage', () => {
    const rows = [{ lot: 'B-301', supplierLength: '50.5', measured: '49.1' }];
    expect(rollDiff(rows[0])?.toString()).toBe('-1.4');
    const { container } = render(
      <MemoryRouter>
        <RollInputTable rows={rows} onChange={() => undefined} />
      </MemoryRouter>,
    );
    expect(container.querySelector('input.bad')).not.toBeNull();
    expect(container.textContent).toContain('-1.4');
  });
});

describe('theme mode', () => {
  it('keeps the manual choice per user and clears it for "system"', () => {
    localStorage.setItem('wms-theme:u1', 'dark');
    expect(readThemeMode('u1')).toBe('dark');
    expect(readThemeMode('u2')).toBe('system');
    applyThemeMode('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    applyThemeMode('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
