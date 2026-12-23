import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FirstUsersResult } from './users';

/**
 * Says which users were created. Random passwords never reach the console, which may be logged: they go to a new file
 * that only the current system user can read. Returns its path, or null when there was nothing to save.
 */
export function reportFirstUsers(result: FirstUsersResult, folder = homedir()): string | null {
  for (const username of result.created) console.log(`✔ created user "${username}"`);
  const entries = Object.entries(result.generated);
  if (entries.length === 0) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(folder, `almarakby-first-passwords-${stamp}.txt`);
  const lines = entries.map(([username, password]) => `${username}: ${password}`);
  writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`✔ first password of ${entries.map(([u]) => u).join(', ')} saved in ${file}`);
  console.log('  Log in, choose a new password, then delete that file.');
  return file;
}
