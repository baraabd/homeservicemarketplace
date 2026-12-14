import { rename } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * Windows file indexers and sync clients can hold a newly staged directory
 * briefly. Always retry the *same* atomic rename, never remove the destination
 * or fall back to writing into it. Callers verify any concurrent winner.
 */
export async function publishLocalDirectory(staged: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(staged, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
      await delay(25 * 2 ** attempt);
    }
  }
}
