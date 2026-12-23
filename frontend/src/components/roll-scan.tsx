import { IconBarcode } from '@tabler/icons-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { S, both } from '../i18n';
import { ApiError, api } from '../lib/api';
import { notifyError, notifyOk } from '../lib/notify';
import { usePermission } from '../lib/permissions';
import { RollDrawer } from './roll-drawer';

export interface ScannedRoll {
  id: string;
  code: string;
}

interface RollScanApi {
  /** Opens a roll's drawer (from anywhere in the app). */
  openRoll: (id: string) => void;
  /**
   * Looks a roll code up. By default it opens the roll's drawer; give `onFound` to use the roll
   * instead (a form that picks rolls adds it). Resolves to the roll, or null when not found.
   */
  scan: (code: string, onFound?: (roll: ScannedRoll) => void) => Promise<ScannedRoll | null>;
}

const Ctx = createContext<RollScanApi | null>(null);

/** Mount once inside the router. Owns the global roll drawer and the scan lookup. */
export function RollScanProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const { pathname } = useLocation();
  // A link in the drawer, or Back: the drawer belongs to the page it was opened on.
  useEffect(() => setOpen(null), [pathname]);
  const openRoll = useCallback((id: string) => setOpen(id), []);
  const scan = useCallback(async (raw: string, onFound?: (roll: ScannedRoll) => void) => {
    const code = raw.trim();
    if (!code) return null;
    try {
      const roll = await api<ScannedRoll>(`/rolls/by-code/${encodeURIComponent(code)}`);
      if (onFound) onFound(roll);
      else setOpen(roll.id);
      return roll;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        const msg = both((d) => d.stk.scan.notFound);
        notifyError(new ApiError(404, 'ROLL_NOT_FOUND', msg.ar, undefined, msg.ar, msg.en));
      } else notifyError(e);
      return null;
    }
  }, []);
  const value = useMemo(() => ({ openRoll, scan }), [openRoll, scan]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {open && <RollDrawer key={open} id={open} onClose={() => setOpen(null)} />}
    </Ctx.Provider>
  );
}

/** `const { scan, openRoll } = useRollScan()`: Sprint 5/6 forms call `scan(code, roll => addRoll(roll))`. */
export function useRollScan(): RollScanApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useRollScan needs <RollScanProvider>');
  return v;
}

const isTyping = (el: EventTarget | null) => {
  const n = el as HTMLElement | null;
  return (
    !!n &&
    (n.tagName === 'INPUT' ||
      n.tagName === 'TEXTAREA' ||
      n.tagName === 'SELECT' ||
      n.isContentEditable)
  );
};

/** Top-bar scan box. USB scanners type the code and press Enter; `/` focuses the box from anywhere. */
export function ScanBox() {
  const { scan } = useRollScan();
  const can = usePermission('rolls.view');
  const ref = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTyping(e.target)) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  if (!can) return null;
  const submit = async () => {
    const c = code;
    setCode('');
    const roll = await scan(c);
    if (roll) notifyOk(`${roll.code}`);
    ref.current?.focus();
  };
  return (
    <label className="ds-fsearch ds-scan" title={S.stk.scan.hint}>
      <IconBarcode size={16} aria-hidden />
      <input
        ref={ref}
        className="ds-input"
        value={code}
        dir="ltr"
        autoComplete="off"
        placeholder={S.stk.scan.placeholder}
        aria-label={S.stk.scan.label}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void submit();
          }
        }}
      />
    </label>
  );
}
