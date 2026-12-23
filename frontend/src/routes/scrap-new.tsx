import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FilesField } from '../components/attachments';
import { useFabricRefresh } from '../components/fabric-paper';
import { Field, FormPage } from '../components/form-page';
import { PageHeader } from '../components/page-header';
import { PartyPicker, WarehousePicker } from '../components/pickers';
import { StockLines, linesReady, linesToDto, type StockLine } from '../components/stock-lines';
import { S } from '../i18n';
import { saveWithFiles } from '../lib/attachments';
import { SCRAP_REASONS, createPaper, type GoodsNote } from '../lib/fabric';
import { notifyOk } from '../lib/notify';
import { useWarehouse } from '../lib/warehouses';

const m = S.fab.m;
const COMPANY = ['none'];

/** The storekeeper writes down what was damaged; nothing moves until the owner approves. */
export function ScrapNewRoute() {
  const navigate = useNavigate();
  const refresh = useFabricRefresh();
  const [warehouseId, setWarehouseId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<StockLine[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const warehouse = useWarehouse(warehouseId);
  const customers = warehouse?.kind === 'CUSTOMER_MATERIAL';
  const save = useMutation({
    mutationFn: () =>
      saveWithFiles(
        createPaper<GoodsNote>('scrap', {
          warehouseId,
          ...(notes.trim() ? { notes } : {}),
          lines: linesToDto(lines).map((l) => ({
            ...l,
            ...(customers ? { ownerCustomerId: customerId } : {}),
          })),
        }),
        files,
      ),
    onSuccess: async (doc) => {
      notifyOk(`${doc.docNo}: ${m.sentForApproval}`);
      await refresh();
      navigate('/scrap');
    },
  });
  return (
    <>
      <PageHeader title={S.cyc.pages.scrapNew[0]} subtitle={S.cyc.pages.scrapNew[1]} />
      <FormPage
        header={
          <div className="ds-three">
            <WarehousePicker
              label={m.warehouse}
              value={warehouseId}
              onChange={(id) => {
                setWarehouseId(id);
                setLines([]);
              }}
            />
            {customers && (
              <PartyPicker
                type="customer"
                label={m.customer}
                value={customerId}
                onChange={(id) => {
                  setCustomerId(id);
                  setLines([]);
                }}
              />
            )}
            <Field label={`${m.notes} (${m.optional})`}>
              <input
                className="ds-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <div className="ds-lbl">
              <span>{S.cyc.files.title}</span>
              <FilesField files={files} onChange={setFiles} />
              <small>{S.cyc.scr.photoNeeded}</small>
            </div>
          </div>
        }
        lines={
          <StockLines
            lines={lines}
            onChange={setLines}
            warehouseId={warehouseId}
            warehouseKind={warehouse?.kind}
            owners={customers ? (customerId ? [customerId] : []) : COMPANY}
            extra={(l, patch) => (
              <Field label={m.reason}>
                <select
                  className="ds-input"
                  value={l.reason ?? ''}
                  onChange={(e) => patch({ reason: e.target.value })}
                >
                  <option value="" />
                  {SCRAP_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {S.cyc.scrapReason[r]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          />
        }
        actions={
          <>
            <button
              type="button"
              className="ds-btn primary"
              disabled={
                save.isPending ||
                !linesReady(lines) ||
                lines.some((l) => !l.reason) ||
                (customers && !customerId) ||
                files.length === 0
              }
              onClick={() => save.mutate()}
            >
              {S.ds.m.sendForApproval}
            </button>
            <button type="button" className="ds-btn" onClick={() => navigate('/scrap')}>
              {S.ds.cancel}
            </button>
          </>
        }
      />
    </>
  );
}
