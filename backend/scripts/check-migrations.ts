import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = join(__dirname, '..', 'prisma', 'migrations');
const TIMESTAMP_RE = /^(\d{14})_/;

function commitTime(): Date {
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: __dirname, encoding: 'utf8' }).trim();
    if (iso) return new Date(iso);
  } catch {
    // no commits yet (fresh repo) — fall back to now, below
  }
  return new Date();
}

function parseFolderTimestamp(folder: string): Date {
  const m = TIMESTAMP_RE.exec(folder);
  if (!m) throw new Error(`migration folder "${folder}" has no leading 14-digit timestamp`);
  const [, ts] = m;
  const year = ts.slice(0, 4);
  const month = ts.slice(4, 6);
  const day = ts.slice(6, 8);
  const hour = ts.slice(8, 10);
  const min = ts.slice(10, 12);
  const sec = ts.slice(12, 14);
  return new Date(`${year}-${month}-${day}T${hour}:${min}:${sec}Z`);
}

function main() {
  const folders = readdirSync(MIGRATIONS_DIR).filter((f) => statSync(join(MIGRATIONS_DIR, f)).isDirectory());
  const seenTimestamps = new Map<string, string>();
  const errors: string[] = [];
  const cutoff = commitTime();

  for (const folder of folders) {
    const m = TIMESTAMP_RE.exec(folder);
    if (!m) {
      errors.push(`"${folder}" does not start with a 14-digit timestamp (YYYYMMDDHHMMSS_name)`);
      continue;
    }
    const ts = m[1];
    const existing = seenTimestamps.get(ts);
    if (existing) errors.push(`"${folder}" shares timestamp ${ts} with "${existing}"`);
    else seenTimestamps.set(ts, folder);

    const when = parseFolderTimestamp(folder);
    if (when.getTime() > cutoff.getTime()) {
      errors.push(`"${folder}" is timestamped ${when.toISOString()}, which is after the commit time ${cutoff.toISOString()}`);
    }
  }

  if (errors.length > 0) {
    console.error('check-migrations: found problems with prisma/migrations folder names:\n');
    for (const e of errors) console.error(`  - ${e}`);
    console.error('\nRename the offending folder(s) so their timestamp sorts correctly and is not in the future.');
    process.exit(1);
  }

  console.log(`check-migrations: ${folders.length} migration folder(s) OK (cutoff ${cutoff.toISOString()}).`);
}

main();
