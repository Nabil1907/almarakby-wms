import type { ReactNode } from 'react';
import { S } from '../i18n';

export function EmptyState({ children }: { children?: ReactNode }) {
  return <div className="ds-empty">{children ?? S.ds.emptyTasks}</div>;
}
