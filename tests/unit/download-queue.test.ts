import { describe, expect, it } from 'vitest';
import { planEnqueue } from '../../src/download/queue';
import type { DownloadTask, DownloadStatus } from '../../src/download/storage';

function task(id: string, status: DownloadStatus, overrides: Partial<DownloadTask> = {}): DownloadTask {
  return {
    id,
    bvid: 'BV1xx411c7mD',
    aid: 1,
    cid: 100,
    page: 1,
    partTitle: '第一集',
    title: '测试视频',
    owner: 'UP',
    multipleParts: false,
    duration: 60,
    qualityId: 80,
    videoCodecs: 'avc1.64001e',
    audioCodecs: 'mp4a.40.2',
    mode: 'merged',
    status,
    phase: '',
    progress: 0,
    downloaded: 0,
    total: 0,
    outputName: '测试视频.mp4',
    error: '',
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  };
}

describe('download enqueue planning', () => {
  it('revives a matching failed task without creating a duplicate row', () => {
    const failed = task('old-task', 'error', {
      progress: 42,
      downloaded: 420,
      total: 1000,
      error: '媒体服务器连续连接失败',
      requiredOrigins: ['https://old.example/*'],
      createdAt: 20,
      updatedAt: 30,
    });
    const requested = task('new-task', 'queued', {
      title: '更新后的标题',
      outputName: '更新后的标题.mp4',
      createdAt: 100,
    });

    const plan = planEnqueue([failed], [requested], 200);

    expect(plan.added).toBe(0);
    expect(plan.revived).toBe(1);
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0]).toMatchObject({
      id: 'old-task',
      title: '更新后的标题',
      status: 'queued',
      phase: '等待重新下载',
      progress: 42,
      downloaded: 420,
      total: 1000,
      error: '',
      createdAt: 20,
      updatedAt: 200,
    });
    expect(plan.writes[0].requiredOrigins).toBeUndefined();
  });

  it('still blocks duplicates that are queued, active, muxing, saving, or paused', () => {
    for (const status of ['queued', 'downloading', 'muxing', 'saving', 'paused'] as const) {
      const plan = planEnqueue([task('existing', status)], [task('requested', 'queued')]);
      expect(plan.writes).toHaveLength(0);
      expect(plan.skipped).toBe(1);
    }
  });

  it('adds a new task after a previously completed task', () => {
    const plan = planEnqueue([task('done', 'completed')], [task('requested', 'queued')]);
    expect(plan.added).toBe(1);
    expect(plan.revived).toBe(0);
    expect(plan.writes[0].id).toBe('requested');
  });

  it('prefers a live duplicate over an older failed duplicate with the same identity', () => {
    const plan = planEnqueue(
      [task('failed', 'error'), task('active', 'paused')],
      [task('requested', 'queued')],
    );
    expect(plan.writes).toHaveLength(0);
    expect(plan.skipped).toBe(1);
  });

  it('revives only one failed row when the same target is submitted more than once', () => {
    const plan = planEnqueue(
      [task('failed', 'error', { updatedAt: 30 })],
      [task('first', 'queued'), task('second', 'queued')],
    );
    expect(plan.revived).toBe(1);
    expect(plan.skipped).toBe(1);
    expect(plan.writes).toHaveLength(1);
    expect(plan.writes[0].id).toBe('failed');
  });

  it('uses the newest failed row when legacy data contains duplicate failures', () => {
    const plan = planEnqueue(
      [task('older', 'error', { updatedAt: 20 }), task('newer', 'error', { updatedAt: 40 })],
      [task('requested', 'queued')],
    );
    expect(plan.writes[0].id).toBe('newer');
  });
});
