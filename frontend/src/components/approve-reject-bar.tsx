import { IconCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { S } from '../i18n';

/** "موافق" and "رفض"; "رفض" swaps the bar for a required reason field. */
export function ApproveRejectBar({
  onApprove,
  onReject,
  approveLabel = S.ds.approve,
  busy,
}: {
  onApprove: () => void;
  onReject: (reason: string) => void;
  approveLabel?: string;
  busy?: boolean;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  if (rejecting) {
    return (
      <div className="ds-rej">
        <input
          className={`ds-input${reason.trim() ? '' : ' bad'}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={S.ds.rejectReason}
          aria-label={S.ds.rejectReason}
          autoFocus
        />
        <div className="ds-row">
          <button type="button" className="ds-btn danger" disabled={!reason.trim() || busy} onClick={() => onReject(reason.trim())}>
            {S.ds.confirmReject}
          </button>
          <button type="button" className="ds-btn ghost" onClick={() => setRejecting(false)}>
            {S.ds.back}
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="ds-btn ok" disabled={busy} onClick={onApprove}>
        <IconCheck size={16} aria-hidden /> {approveLabel}
      </button>
      <button type="button" className="ds-btn ghost" onClick={() => setRejecting(true)}>
        {S.ds.reject}
      </button>
    </>
  );
}
