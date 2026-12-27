import type { DownloadTask } from './storage';

export interface EnqueuePlan {
  writes: DownloadTask[];
  added: number;
  revived: number;
  skipped: number;
  queued: number;
}

export interface QueueOrderUpdate {
  id: string;
  queueOrder: number;
}

export function taskIdentity(task: Pick<DownloadTask, 'bvid' | 'cid' | 'mode' | 'qualityId'>): string {
  return `${task.bvid}|${task.cid}|${task.mode}|${task.qualityId}`;
}

export function queueRank(task: Pick<DownloadTask, 'createdAt' | 'queueOrder'>): number {
  return task.queueOrder ?? task.createdAt;
}

export function pendingTasksInOrder(tasks: readonly DownloadTask[]): DownloadTask[] {
  return tasks
    .filter((task) => task.status === 'queued' || task.status === 'paused')
    .sort((a, b) => queueRank(a) - queueRank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function nextQueueOrder(tasks: readonly DownloadTask[]): number {
  return tasks.reduce((highest, task) => Math.max(highest, queueRank(task)), 0) + 1;
}

export function planQueueReorder(
  tasks: readonly DownloadTask[],
  draggedId: string,
  targetId: string,
  after: boolean,
): QueueOrderUpdate[] | null {
  if (draggedId === targetId) return null;
  const context = tasks
    .filter((task) => ['queued', 'paused', 'downloading', 'muxing', 'saving'].includes(task.status))
    .sort((a, b) => queueRank(a) - queueRank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const queued = context.filter((task) => task.status === 'queued');
  const dragged = queued.find((task) => task.id === draggedId);
  if (!dragged || !queued.some((task) => task.id === targetId)) return null;
  const remaining = queued.filter((task) => task.id !== draggedId);
  const targetIndex = remaining.findIndex((task) => task.id === targetId);
  remaining.splice(targetIndex + (after ? 1 : 0), 0, dragged);
  if (remaining.every((task, index) => task.id === queued[index].id)) return null;

  let queuedIndex = 0;
  const reordered = context.map((task) => task.status === 'queued' ? remaining[queuedIndex++] : task);
  return reordered.map((task, index) => ({ id: task.id, queueOrder: index + 1 }));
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
        queueOrder: previous.queueOrder,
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
