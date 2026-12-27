import { describe, expect, it } from 'vitest';
import { nextQueueOrder, pendingTasksInOrder, planQueueReorder } from '../../src/download/queue';
import type { DownloadTask, DownloadStatus } from '../../src/download/storage';

function task(id: string, status: DownloadStatus, queueOrder?: number, createdAt = 10): DownloadTask {
  return {
    id,
    bvid: `BV1xx411c7m${id.slice(0, 1)}`,
    aid: 1,
    cid: 100,
    page: 1,
    partTitle: '分 P',
    title: id,
    owner: 'UP',
    multipleParts: false,
    duration: 10,
    qualityId: 80,
    videoCodecs: 'avc1',
    audioCodecs: 'mp4a',
    mode: 'merged',
    status,
    phase: '',
    progress: 0,
    downloaded: 0,
    total: 0,
    outputName: `${id}.mp4`,
    error: '',
    queueOrder,
    createdAt,
    updatedAt: createdAt,
  };
}

describe('download queue ordering', () => {
  it('uses the saved queue order and falls back to creation time for older tasks', () => {
    const ordered = pendingTasksInOrder([
      task('queued-c', 'queued', 3),
      task('legacy-b', 'paused', undefined, 20),
      task('queued-a', 'queued', 1),
      task('completed', 'completed', 0),
    ]);
    expect(ordered.map((item) => item.id)).toEqual(['queued-a', 'queued-c', 'legacy-b']);
  });

  it('moves a queued task before or after another queued task', () => {
    const tasks = [task('a', 'queued', 1), task('b', 'queued', 2), task('c', 'queued', 3)];
    expect(planQueueReorder(tasks, 'c', 'a', false)?.map((item) => item.id)).toEqual(['c', 'a', 'b']);
    expect(planQueueReorder(tasks, 'a', 'c', true)?.map((item) => item.id)).toEqual(['b', 'c', 'a']);
  });

  it('keeps paused task slots intact while reordering queued tasks around them', () => {
    const tasks = [
      task('paused', 'paused', 1),
      task('a', 'queued', 2),
      task('b', 'queued', 3),
    ];
    const updates = planQueueReorder(tasks, 'b', 'a', false);
    expect(updates).toEqual([
      { id: 'paused', queueOrder: 1 },
      { id: 'b', queueOrder: 2 },
      { id: 'a', queueOrder: 3 },
    ]);
  });

  it('keeps the active task slot intact while queued tasks are reordered', () => {
    const tasks = [
      task('active', 'downloading', 1),
      task('a', 'queued', 2),
      task('b', 'queued', 3),
    ];
    expect(planQueueReorder(tasks, 'b', 'a', false)).toEqual([
      { id: 'active', queueOrder: 1 },
      { id: 'b', queueOrder: 2 },
      { id: 'a', queueOrder: 3 },
    ]);
  });

  it('rejects non-queued drags and no-op reorders', () => {
    const tasks = [task('active', 'downloading', 1), task('failed', 'error', 2), task('queued', 'queued', 3)];
    expect(planQueueReorder(tasks, 'active', 'queued', false)).toBeNull();
    expect(planQueueReorder(tasks, 'failed', 'queued', false)).toBeNull();
    expect(planQueueReorder(tasks, 'queued', 'queued', false)).toBeNull();
  });

  it('appends new queue entries after every existing pending task', () => {
    expect(nextQueueOrder([task('legacy', 'paused', undefined, 500), task('queued', 'queued', 8)])).toBe(501);
  });
});
