/**
 * Fails when code outside a repository reaches the database (README, "Architecture").
 * ESLint stops the imports; this stops the calls: `this.prisma.…`, `prisma.$…`, `new PrismaClient`,
 * raw queries and the TransactionManager's `client`, which is there for repositories only.
 *
 *   pnpm --filter backend check:layers
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(__dirname, '..', 'src');

/** The transaction helper, the client it wraps, and the base class of every repository. */
const ALLOWED = [
  'prisma/prisma.service.ts',
  'prisma/transaction-manager.ts',
  'prisma/base.repository.ts',
];

const FORBIDDEN: [RegExp, string][] = [
  [/\bthis\s*\.\s*prisma\b/, 'uses Prisma directly'],
  [/\bprisma\s*\.\s*\$/, 'uses Prisma directly'],
  [/\bnew\s+PrismaClient\b/, 'opens its own Prisma client'],
  [/\.\s*\$(queryRaw|executeRaw|transaction)/, 'runs a raw query or a transaction of its own'],
  [/\b(tx|transactions)\s*\.\s*client\b/, "reads the transaction manager's client"],
];

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split(sep).join('/'))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.repository.ts') && !f.endsWith('.spec.ts'))
  .filter((f) => !ALLOWED.includes(f));

const problems: string[] = [];
for (const file of files) {
  const text = readFileSync(join(SRC, file), 'utf8')
    // Blank out comments but keep the line numbers.
    .replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, (c) => c.replace(/[^\n]/g, ' '));
  for (const [pattern, why] of FORBIDDEN)
    for (const m of text.matchAll(new RegExp(pattern, 'g'))) {
      const line = text.slice(0, m.index).split('\n').length;
      problems.push(`${relative(process.cwd(), join(SRC, file))}:${line} ${why}`);
    }
}

if (problems.length) {
  console.error('Only *.repository.ts files may talk to the database:\n');
  for (const p of problems) console.error(`  ${p}`);
  console.error('\nMove the query into a repository and inject that instead.');
  process.exit(1);
}
console.log(
  `Layers OK: ${files.length} files outside the repositories, none of them queries the database.`,
);
