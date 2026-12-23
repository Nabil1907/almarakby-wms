import { useStatusMap, type Tone } from '../lib/statuses';

/**
 * A status as a round chip. Give the document type and status and the label/tone come from
 * lib/statuses.ts (built from /meta/enums); or give `tone` + `label` for ad-hoc chips.
 */
export function StatusChip({
  type,
  status,
  tone,
  label,
}: {
  type?: string;
  status?: string;
  tone?: Tone;
  label?: string;
}) {
  const map = useStatusMap();
  const info = status ? map(type, status) : undefined;
  return <span className={`ds-chip ${tone ?? info?.tone ?? 'muted'}`}>{label ?? info?.label}</span>;
}
