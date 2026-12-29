import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WarehousePicker } from './pickers';

const store = (id: string, factoryId: string, kind: string, nameAr: string) => ({
  id,
  factoryId,
  kind,
  nameAr,
  nameEn: nameAr,
  isActive: true,
  locations: [],
});
const tree = {
  factories: [
    {
      id: 'f1',
      nameAr: 'الوراق',
      nameEn: 'Warraq',
      warehouses: [
        store('w1', 'f1', 'FABRIC', 'مخزن قماش الوراق'),
        store('w2', 'f1', 'LINING', 'مخزن بطانة الوراق'),
      ],
    },
    {
      id: 'f2',
      nameAr: 'أكتوبر',
      nameEn: 'October',
      warehouses: [store('w3', 'f2', 'FABRIC', 'مخزن قماش أكتوبر')],
    },
  ],
};
vi.mock('../lib/master-data', async (original) => ({
  ...(await original<typeof import('../lib/master-data')>()),
  useTree: () => ({ data: tree }),
}));

function Harness({ onPick }: { onPick: (id: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <QueryClientProvider client={new QueryClient()}>
      <WarehousePicker
        label="المخزن"
        value={value}
        onChange={(id) => {
          setValue(id);
          onPick(id);
        }}
      />
    </QueryClientProvider>
  );
}

describe('choosing a warehouse in two steps', () => {
  beforeEach(() => localStorage.clear());

  it('asks for the factory, then offers only its stores by their kind', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const [factory, kind] = screen.getAllByRole('combobox');
    expect(screen.queryByRole('option', { name: 'أقمشة' })).toBeNull();
    fireEvent.change(factory, { target: { value: 'f1' } });
    fireEvent.change(kind, { target: { value: 'w1' } });
    expect(onPick).toHaveBeenLastCalledWith('w1');
    expect(screen.queryByText('مخزن قماش أكتوبر')).toBeNull();
  });

  it('takes the only store of a factory by itself, and never keeps the store of the factory before', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const [factory] = screen.getAllByRole('combobox');
    fireEvent.change(factory, { target: { value: 'f2' } });
    expect(onPick).toHaveBeenLastCalledWith('w3');
    fireEvent.change(factory, { target: { value: 'f1' } });
    expect(onPick).toHaveBeenLastCalledWith('');
  });
});
