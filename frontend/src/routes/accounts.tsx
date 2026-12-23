import { IconPrinter } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '../components/confirm-dialog';
import { DataTable, type Col } from '../components/data-table';
import { Ltr } from '../components/doc-no';
import { FilterToolbar, useUrlFilters } from '../components/filter-toolbar';
import { PagePending } from '../components/load-error';
import { PageHeader } from '../components/page-header';
import { SideDrawer } from '../components/side-drawer';
import { S } from '../i18n';
import {
  cancelPayment,
  recordPayment,
  useAccounts,
  useStatement,
  type AccountRow,
  type AccountSide,
  type Balance,
  type PayMethod,
  type Statement,
  type StatementLine,
} from '../lib/accounts';
import { formatAmount, formatDate, formatMoney, formatNumber } from '../lib/format';
import { useCurrencies, useTree } from '../lib/master-data';
import { useName } from '../lib/name';
import { newId } from '../lib/new-id';
import { notifyError, notifyOk } from '../lib/notify';
import { allows, usePermission, usePermissions } from '../lib/permissions';

const BASE = 'EGP';
const AMOUNT = /^\d{1,11}(\.\d{1,2})?$/;
const RATE = /^\d{1,8}(\.\d{1,6})?$/;
const METHODS: PayMethod[] = ['CASH', 'BANK', 'CHEQUE'];
const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(new Date());
const payKey = (side: AccountSide) =>
  side === 'suppliers' ? 'supplier_accounts.pay' : 'customer_accounts.pay';
const isPayment = (l: { kind: string }) => l.kind === 'PAYMENT' || l.kind === 'REFUND';

/** Each currency on its own line: they are never added together. */
function Amounts({ of, pick }: { of: Balance[]; pick: 'charged' | 'paid' | 'balance' }) {
  if (of.length === 0) return <>—</>;
  return (
    <>
      {of.map((b) => (
        <div key={b.currencyCode}>{formatAmount(b[pick], b.currencyCode)}</div>
      ))}
    </>
  );
}

export const SupplierAccountsRoute = () => <AccountsPage side="suppliers" />;
export const CustomerAccountsRoute = () => <AccountsPage side="customers" />;

function AccountsPage({ side }: { side: AccountSide }) {
  const f = useUrlFilters();
  const party = f.get('party');
  return party ? (
    <StatementView side={side} id={party} onBack={() => f.set('party', '')} />
  ) : (
    <AccountList side={side} onOpen={(id) => f.set('party', id)} />
  );
}

function AccountList({ side, onOpen }: { side: AccountSide; onOpen: (id: string) => void }) {
  const f = useUrlFilters();
  const name = useName();
  const t = S.acc;
  const { data, isLoading, error } = useAccounts(side, f.get('q'));
  const cols: Col<AccountRow>[] = [
    { id: 'name', header: t[side].party, sortValue: (r) => name(r), cell: (r) => <b>{name(r)}</b> },
    {
      id: 'charged',
      header: t[side].charged,
      num: true,
      cell: (r) => <Amounts of={r.balances} pick="charged" />,
    },
    { id: 'paid', header: t.paid, num: true, cell: (r) => <Amounts of={r.balances} pick="paid" /> },
    {
      id: 'balance',
      header: t[side].balance,
      num: true,
      cell: (r) => (
        <b>
          <Amounts of={r.balances} pick="balance" />
        </b>
      ),
    },
    {
      id: 'unpriced',
      header: t.unpriced,
      num: true,
      cell: (r) => (r.unpriced ? formatNumber(r.unpriced) : '—'),
    },
    {
      id: 'last',
      header: t.lastAt,
      sortValue: (r) => r.lastAt ?? '',
      cell: (r) => (r.lastAt ? formatDate(r.lastAt) : '—'),
    },
  ];
  return (
    <>
      <PageHeader title={t[side].title} subtitle={t[side].subtitle} />
      <FilterToolbar searchPlaceholder={t[side].search} />
      <DataTable
        columns={cols}
        rows={data?.items ?? []}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error}
        onOpen={(r) => onOpen(r.id)}
      />
    </>
  );
}

function StatementView({
  side,
  id,
  onBack,
}: {
  side: AccountSide;
  id: string;
  onBack: () => void;
}) {
  const name = useName();
  const t = S.acc;
  const canPay = usePermission(payKey(side));
  const { data, error } = useStatement(side, id);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState<StatementLine | null>(null);
  if (!data) return <PagePending error={error} />;
  const cols: Col<StatementLine>[] = [
    { id: 'at', header: S.ds.cols.date, cell: (l) => formatDate(l.at) },
    {
      id: 'kind',
      header: t.entry,
      cell: (l) => (
        <>
          {t.kinds[l.kind]} {l.docNo && <Ltr>{l.docNo}</Ltr>}
          {l.method && <small> · {t.methods[l.method]}</small>}
          {(l.reference || l.note) && (
            <small className="ds-muted">
              {' '}
              · {[l.reference, l.note].filter(Boolean).join(' · ')}
            </small>
          )}
        </>
      ),
    },
    { id: 'factory', header: S.stk.factory, cell: (l) => name(l.factory) },
    {
      id: 'rate',
      header: t.rate,
      num: true,
      cell: (l) => (l.currencyCode === BASE ? '—' : <Ltr>{Number(l.exchangeRate)}</Ltr>),
    },
    {
      id: 'amount',
      header: t.amount,
      num: true,
      cell: (l) => (l.amount === null ? t.noPrice : formatAmount(l.amount, l.currencyCode)),
    },
    {
      id: 'balance',
      header: t[side].balance,
      num: true,
      cell: (l) => <b>{formatAmount(l.balance, l.currencyCode)}</b>,
    },
    ...(canPay
      ? [
          {
            id: 'act',
            header: '',
            cell: (l: StatementLine) =>
              isPayment(l) && (
                <button
                  type="button"
                  className="ds-btn sm ghost ds-noprint"
                  onClick={() => setCancelling(l)}
                >
                  {t.cancelPayment}
                </button>
              ),
          },
        ]
      : []),
  ];
  return (
    <div className="ds-report">
      <PageHeader
        title={name(data.party)}
        subtitle={t[side].statement}
        actions={
          <div className="ds-row wrap ds-noprint">
            <button type="button" className="ds-btn ghost" onClick={onBack}>
              {t.back}
            </button>
            <button type="button" className="ds-btn ghost" onClick={() => window.print()}>
              <IconPrinter size={16} aria-hidden /> {S.rep.print}
            </button>
            {canPay && (
              <button type="button" className="ds-btn primary" onClick={() => setPaying(true)}>
                {t.addPayment}
              </button>
            )}
          </div>
        }
      />
      <p className="ds-printonly">
        {S.rep.printedAt} {formatDate(new Date())}
      </p>
      {data.balances.map((b) => (
        <p key={b.currencyCode}>
          {t[side].charged}: {formatAmount(b.charged, b.currencyCode)} · {t.paid}:{' '}
          {formatAmount(b.paid, b.currencyCode)} · {t[side].balance}:{' '}
          <b>{formatAmount(b.balance, b.currencyCode)}</b>
        </p>
      ))}
      <DataTable
        columns={cols}
        rows={data.lines}
        rowKey={(l) => `${l.id}${l.currencyCode}${l.amount}`}
      />
      {data.cancelled.length > 0 && (
        <details className="ds-noprint" style={{ marginTop: 14 }}>
          <summary>
            {t.cancelled} ({formatNumber(data.cancelled.length)})
          </summary>
          <ul>
            {data.cancelled.map((c) => (
              <li key={c.id}>
                {t.kinds[c.kind]} {formatAmount(c.amount, c.currencyCode)} · {formatDate(c.paidOn)}{' '}
                · {c.reason} · {c.cancelledBy && name(c.cancelledBy)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {paying && <PaymentDrawer side={side} data={data} onClose={() => setPaying(false)} />}
      {cancelling && (
        <CancelDialog side={side} line={cancelling} onClose={() => setCancelling(null)} />
      )}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['accounts'] });
}

function CancelDialog({
  side,
  line,
  onClose,
}: {
  side: AccountSide;
  line: StatementLine;
  onClose: () => void;
}) {
  const t = S.acc;
  const refresh = useRefresh();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t.cancelPayment}
      confirmLabel={t.cancelPayment}
      ready={reason.trim().length >= 3}
      message={
        <>
          {t.confirmCancel(
            formatAmount(line.amount!.replace('-', ''), line.currencyCode),
            formatDate(line.at),
          )}
          <label className="ds-fsel" style={{ marginTop: 10, display: 'block' }}>
            <span>{S.ds.m.reason}</span>
            <input
              className="ds-input"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </>
      }
      onConfirm={async () => {
        try {
          await cancelPayment(side, line.id, reason.trim());
          notifyOk(t.paymentCancelled);
        } catch (e) {
          notifyError(e);
        }
        await refresh();
      }}
    />
  );
}

function PaymentDrawer({
  side,
  data,
  onClose,
}: {
  side: AccountSide;
  data: Statement;
  onClose: () => void;
}) {
  const t = S.acc;
  const name = useName();
  const refresh = useRefresh();
  const { data: currencies } = useCurrencies();
  const { data: tree } = useTree('true');
  const { data: permissions } = usePermissions();
  const factories = (tree?.factories ?? []).filter((x) =>
    allows(permissions, payKey(side), { factoryId: x.id }),
  );
  const [chosenFactory, setFactory] = useState('');
  // Someone with a single factory has nothing to choose.
  const factoryId = chosenFactory || (factories.length === 1 ? factories[0].id : '');
  // One id for this payment however many times it is sent.
  const [id] = useState(newId);
  const [kind, setKind] = useState<'PAYMENT' | 'REFUND'>('PAYMENT');
  const [method, setMethod] = useState<PayMethod>('CASH');
  const [currencyCode, setCurrency] = useState(
    data.balances.find((b) => Number(b.balance) > 0)?.currencyCode ?? BASE,
  );
  const [typedRate, setRate] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const foreign = currencyCode !== BASE;
  const rate = typedRate ?? currencies?.find((c) => c.code === currencyCode)?.defaultRate ?? '';
  const balance = Number(data.balances.find((b) => b.currencyCode === currencyCode)?.balance ?? 0);
  const amountOk = AMOUNT.test(amount) && Number(amount) > 0;
  const ready =
    amountOk &&
    !!factoryId &&
    !!paidOn &&
    paidOn <= today() &&
    (!foreign || (RATE.test(rate) && Number(rate) > 0));
  const after = balance + (kind === 'PAYMENT' ? -1 : 1) * Number(amount || 0);

  const save = async () => {
    setSaving(true);
    try {
      await recordPayment(side, data.party.id, {
        id,
        factoryId,
        kind,
        method,
        currencyCode,
        amount,
        ...(foreign ? { exchangeRate: rate } : {}),
        paidOn,
        reference,
        note,
      });
      notifyOk(t.paymentSaved);
      await refresh();
      onClose();
    } catch (e) {
      notifyError(e);
      setSaving(false);
    }
  };
  return (
    <SideDrawer
      open
      onClose={onClose}
      title={t.addPayment}
      subtitle={name(data.party)}
      footer={
        <button
          type="button"
          className="ds-btn primary"
          disabled={!ready || saving}
          onClick={() => void save()}
        >
          {t.savePayment}
        </button>
      }
    >
      {factories.length > 1 && (
        <label className="ds-fsel">
          <span>{S.stk.factory}</span>
          <select
            className="ds-input"
            value={factoryId}
            onChange={(e) => setFactory(e.target.value)}
          >
            <option value="" />
            {factories.map((x) => (
              <option key={x.id} value={x.id}>
                {name(x)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="ds-two">
        <label className="ds-fsel">
          <span>{t.kind}</span>
          <select
            className="ds-input"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="PAYMENT">{t[side].payment}</option>
            <option value="REFUND">{t[side].refund}</option>
          </select>
        </label>
        <label className="ds-fsel">
          <span>{t.method}</span>
          <select
            className="ds-input"
            value={method}
            onChange={(e) => setMethod(e.target.value as PayMethod)}
          >
            {METHODS.map((x) => (
              <option key={x} value={x}>
                {t.methods[x]}
              </option>
            ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{t.currency}</span>
          <select
            className="ds-input"
            value={currencyCode}
            onChange={(e) => {
              setCurrency(e.target.value);
              setRate(null);
            }}
          >
            {(currencies ?? [])
              // What customers owe is in pounds.
              .filter((c) => side === 'suppliers' || c.code === BASE)
              .map((c) => (
                <option key={c.code} value={c.code}>
                  {name(c)}
                </option>
              ))}
          </select>
        </label>
        <label className="ds-fsel">
          <span>{t.amount}</span>
          <input
            className="ds-input"
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value.trim())}
          />
        </label>
        {foreign && (
          <label className="ds-fsel">
            <span>{t.payRate}</span>
            <input
              className="ds-input"
              inputMode="decimal"
              dir="ltr"
              value={rate}
              onChange={(e) => setRate(e.target.value.trim())}
            />
          </label>
        )}
        <label className="ds-fsel">
          <span>{t.paidOn}</span>
          <input
            type="date"
            className="ds-input"
            max={today()}
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
          />
        </label>
        <label className="ds-fsel">
          <span>{t.reference}</span>
          <input
            className="ds-input"
            maxLength={80}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        <label className="ds-fsel">
          <span>{t.note}</span>
          <input
            className="ds-input"
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
      <p style={{ marginTop: 14 }}>
        {t[side].balance}: {formatAmount(balance, currencyCode)}
        {amountOk && (
          <>
            <br />
            {t.afterThis}: <b>{formatAmount(after, currencyCode)}</b>
          </>
        )}
      </p>
      {foreign && ready && (
        <p className="ds-muted">
          {t.inEgp}: {formatMoney(Number(amount) * Number(rate))}
        </p>
      )}
      {amountOk && after < 0 && <p role="alert">{t[side].overpaid}</p>}
    </SideDrawer>
  );
}
