import { S } from '../../i18n';
import { StatusChip } from '../../components/status-chip';
import type { MockMove } from './shared';

export function MoveTypeLabel({ t }: { t: MockMove['type'] }) {
  const tone = t === 'receipt' ? 'ok' : t === 'transfer' ? 'tape' : 'muted';
  return <StatusChip tone={tone} label={S.ds.m.moveTypes[t]} />;
}
