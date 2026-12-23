import type { ReactNode } from 'react';
import { both, type Bi } from '../i18n';
import { BiText } from './bilingual';
import { DocNo } from './doc-no';

/**
 * The printable document: white paper, black text, company header and number, a meta row,
 * a bordered table, and three signature boxes. The print stylesheet (ds.css) hides everything else.
 */
export function PaperDocument({
  company,
  factory,
  title,
  no,
  date,
  meta = [],
  columns,
  rows,
  signs = [both((d) => d.ds.signManager), both((d) => d.ds.signGate), both((d) => d.ds.signReceiver)],
}: {
  company: Bi;
  factory?: Bi;
  title: Bi;
  no: string;
  date: string;
  meta?: ReactNode[];
  columns: Bi[];
  rows: ReactNode[][];
  signs?: Bi[];
}) {
  return (
    <div className="ds-paper">
      <div className="ds-pph">
        <div>
          <b className="co"><BiText {...company} /></b>
          {factory && <small><BiText {...factory} /></small>}
        </div>
        <div className="ds-pno">
          <b><BiText {...title} /></b>
          <span>
            <BiText {...both((d) => d.ds.paperNo)} /> <DocNo no={no} />
          </span>
          <small>{date}</small>
        </div>
      </div>
      <div className="ds-pmeta">
        {meta.map((m, i) => (
          <span key={i}>{m}</span>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.ar}><BiText {...c} /></th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ds-signs">
        {signs.map((s) => (
          <div key={s.ar}><BiText {...s} /></div>
        ))}
      </div>
    </div>
  );
}
