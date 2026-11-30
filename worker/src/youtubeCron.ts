import type { Env } from './index';
import { runScheduledYouTubeSync } from './d1Api';

export async function scheduled(_controller: { cron: string; scheduledTime: number }, env: Env): Promise<void> {
  if (!env.DB) return;
  try {
    await runScheduledYouTubeSync(env);
  } catch (cause) {
    console.error('YouTube scheduled sync failed:', cause instanceof Error ? cause.message : 'unknown');
  }
}
