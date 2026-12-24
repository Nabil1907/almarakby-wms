import { Modal } from '@mantine/core';
import type { ReactNode } from 'react';
import { S } from '../i18n';

/** For every destructive action. The confirm button says what it will do, never just "OK". */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  danger = true,
  ready = true,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
  title: string;
  message?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** False while something the action needs (a reason) is still missing. */
  ready?: boolean;
}) {
  return (
    <Modal opened={open} onClose={onClose} title={title} centered zIndex={500}>
      {message && <p style={{ marginTop: 0 }}>{message}</p>}
      <div className="ds-row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="ds-btn ghost" onClick={onClose}>
          {S.common.back}
        </button>
        <button
          type="button"
          disabled={!ready}
          className={`ds-btn ${danger ? 'danger' : 'primary'}`}
          onClick={async () => {
            onClose();
            await onConfirm();
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
