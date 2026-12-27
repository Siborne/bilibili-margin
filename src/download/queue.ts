import type { DownloadTask } from './storage';

export interface EnqueuePlan {
  writes: DownloadTask[];
  added: number;
  revived: number;
  skipped: number;
  queued: number;
}

export function taskIdentity(task: Pick<DownloadTask, 'bvid' | 'cid' | 'mode' | 'qualityId'>): string {
  return `${task.bvid}|${task.cid}|${task.mode}|${task.qualityId}`;
}

export function planEnqueue(
  existing: readonly DownloadTask[],
  requested: readonly DownloadTask[],
  now = Date.now(),
): EnqueuePlan {
  const live = new Set<string>();
  const failed = new Map<string, DownloadTask>();
  for (const task of existing) {
    const key = taskIdentity(task);
    if (task.status === 'error') {
      const previous = failed.get(key);
      if (!previous || task.updatedAt > previous.updatedAt) failed.set(key, task);
    } else if (task.status !== 'completed') {
      live.add(key);
    }
  }

  const writes: DownloadTask[] = [];
  let added = 0;
  let revived = 0;
  let skipped = 0;
  for (const task of requested) {
    const key = taskIdentity(task);
    if (live.has(key)) {
      skipped++;
      continue;
    }
    const previous = failed.get(key);
    if (previous) {
      failed.delete(key);
      live.add(key);
      writes.push({
        ...task,
        id: previous.id,
        status: 'queued',
        phase: '等待重新下载',
        progress: previous.progress,
        downloaded: previous.downloaded,
        total: previous.total,
        error: '',
        requiredOrigins: undefined,
        createdAt: previous.createdAt,
        updatedAt: now,
      });
      revived++;
      continue;
    }
    live.add(key);
    writes.push(task);
    added++;
  }
  return { writes, added, revived, skipped, queued: writes.length };
}
