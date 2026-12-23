import { Group, Select } from '@mantine/core';
import { S } from '../i18n';
import { useName } from '../lib/name';
import { useScopes, type MyScope } from '../lib/permissions';

export interface ScopeValue {
  scopeType: 'ALL' | 'FACTORY' | 'WAREHOUSE';
  factoryId?: string;
  warehouseId?: string;
}

export const emptyScope: ScopeValue = { scopeType: 'ALL' };

/** True when the picked scope is complete (a factory / warehouse is chosen where needed). */
export const scopeComplete = (s: ScopeValue) =>
  s.scopeType === 'ALL' ||
  (s.scopeType === 'FACTORY' && !!s.factoryId) ||
  (s.scopeType === 'WAREHOUSE' && !!s.warehouseId);

export function ScopePicker({
  value,
  onChange,
}: {
  value: ScopeValue;
  onChange: (v: ScopeValue) => void;
}) {
  const { data } = useScopes();
  const name = useName();
  return (
    <Group grow align="flex-start">
      <Select
        label={S.scope.type}
        allowDeselect={false}
        data={[
          { value: 'ALL', label: S.scope.ALL },
          { value: 'FACTORY', label: S.scope.FACTORY },
          { value: 'WAREHOUSE', label: S.scope.WAREHOUSE },
        ]}
        value={value.scopeType}
        onChange={(v) => onChange({ scopeType: (v as ScopeValue['scopeType']) ?? 'ALL' })}
      />
      {value.scopeType === 'FACTORY' && (
        <Select
          label={S.scope.factory}
          data={(data?.factories ?? []).map((f) => ({ value: f.id, label: name(f) }))}
          value={value.factoryId ?? null}
          onChange={(v) => onChange({ scopeType: 'FACTORY', factoryId: v ?? undefined })}
        />
      )}
      {value.scopeType === 'WAREHOUSE' && (
        <Select
          label={S.scope.warehouse}
          searchable
          data={(data?.warehouses ?? []).map((w) => ({
            value: w.id,
            label: name(w) + ' · ' + w.code,
          }))}
          value={value.warehouseId ?? null}
          onChange={(v) => onChange({ scopeType: 'WAREHOUSE', warehouseId: v ?? undefined })}
        />
      )}
    </Group>
  );
}

/** Human label of a scope ("كل المصانع" / the factory / the warehouse). */
export function useScopeLabel() {
  const { data } = useScopes();
  const name = useName();
  return (
    s:
      | Pick<MyScope, 'type' | 'factoryId' | 'warehouseId'>
      | { scopeType: string; factoryId?: string | null; warehouseId?: string | null },
  ) => {
    const type = 'type' in s ? s.type : s.scopeType;
    if (type === 'ALL') return S.scope.ALL;
    if (type === 'FACTORY')
      return name(data?.factories.find((f) => f.id === s.factoryId)) || S.scope.FACTORY;
    return name(data?.warehouses.find((w) => w.id === s.warehouseId)) || S.scope.WAREHOUSE;
  };
}
