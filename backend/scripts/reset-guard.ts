const hostOf = (url: string | undefined) => {
  try {
    return new URL(url ?? '').hostname;
  } catch {
    return '';
  }
};

/** Why `db:reset:clean` must not run, or null when it may. */
export function resetRefusal(env: NodeJS.ProcessEnv, args: string[]): string | null {
  if (env.NODE_ENV === 'production') return 'Refused: NODE_ENV is production.';
  for (const key of ['DATABASE_URL', 'REDIS_URL']) {
    const host = hostOf(env[key]);
    if (host !== 'localhost')
      return `Refused: ${key} points at "${host || '(nothing)'}", not localhost.`;
  }
  if (!args.includes('--yes')) {
    const name = new URL(env.DATABASE_URL!).pathname.slice(1);
    return (
      `This deletes everything in the database "${name}", the uploaded files and the app's keys in Redis, ` +
      "and leaves `admin` and the owner's account. Back up first, then run: pnpm db:reset:clean --yes"
    );
  }
  return null;
}
