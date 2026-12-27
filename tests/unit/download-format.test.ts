import { describe, expect, it } from 'vitest';
import {
  bvidFromInput,
  pageFromInput,
} from '../../src/download/bili';
import {
  defaultQualityId,
  downloadErrorMessage,
  outputFilename,
  safeFilename,
  selectFormats,
  type RawPlayInfo,
} from '../../src/download/format';

const playInfo: RawPlayInfo = {
  timelength: 60000,
  support_formats: [
    { quality: 80, new_description: '1080P 高清' },
    { quality: 129, new_description: 'HDR 真彩' },
  ],
  dash: {
    duration: 60,
    video: [
      { id: 80, baseUrl: 'https://cdn.example/avc-80.m4s', backupUrl: ['http://cdn.example/avc-backup.m4s'], codecs: 'avc1.640032', bandwidth: 1_000_000, height: 1080, width: 1920, frameRate: 30 },
      { id: 80, baseUrl: 'https://cdn.example/hevc-80.m4s', codecs: 'hev1.1.6.L120', bandwidth: 700_000, height: 1080, width: 1920, frameRate: 30 },
      { id: 129, baseUrl: 'https://cdn.example/avc-129.m4s', codecs: 'avc1.640033', bandwidth: 4_000_000, height: 2160, width: 3840, frameRate: '60/1' },
    ],
    audio: [
      { id: 30280, baseUrl: 'https://cdn.example/aac.m4s', codecs: 'mp4a.40.2', bandwidth: 192_000 },
      { id: 30250, baseUrl: 'https://cdn.example/flac.m4s', codecs: 'fLaC', bandwidth: 1_500_000 },
    ],
  },
};

describe('download format selection', () => {
  it('groups DASH tracks by quality and prefers AVC for compatibility', () => {
    const formats = selectFormats(playInfo);
    expect(formats.qualities.map((quality) => quality.id)).toEqual([129, 80]);
    expect(formats.qualities.find((quality) => quality.id === 80)?.codecLabel).toBe('AVC');
    expect(formats.qualities.find((quality) => quality.id === 129)?.frameRate).toBe(60);
    expect(formats.audios[0].codecs).toBe('mp4a.40.2');
  });

  it('keeps signed URLs on https and removes duplicates', () => {
    const formats = selectFormats(playInfo);
    const urls = formats.qualities.find((quality) => quality.id === 80)?.stream.urls ?? [];
    expect(urls).toHaveLength(2);
    expect(urls.every((url) => url.startsWith('https://'))).toBe(true);
  });

  it('defaults to a compatible quality no higher than 1080P', () => {
    expect(defaultQualityId(selectFormats(playInfo).qualities)).toBe(80);
  });

  it('accepts BV ids and Bilibili video URLs', () => {
    expect(bvidFromInput('BV1xx411c7mD')).toBe('BV1xx411c7mD');
    expect(bvidFromInput('https://www.bilibili.com/video/BV1xx411c7mD/?p=2')).toBe('BV1xx411c7mD');
    expect(bvidFromInput('https://example.com/not-a-video')).toBeNull();
  });

  it('reads the part number from pasted Bilibili URLs', () => {
    expect(pageFromInput('https://www.bilibili.com/video/BV1xx411c7mD/?p=2')).toBe(2);
    expect(pageFromInput('https://www.bilibili.com/video/BV1xx411c7mD?p=12&t=3')).toBe(12);
    expect(pageFromInput('BV1xx411c7mD')).toBeUndefined();
    expect(pageFromInput('https://www.bilibili.com/video/BV1xx411c7mD?p=0')).toBeUndefined();
  });

  it('builds Windows-safe output names without changing the title', () => {
    expect(safeFilename('  A/B:C*?  ', 'mp4')).toBe('A_B_C__.mp4');
    expect(safeFilename('CON', 'mp4')).toBe('_CON.mp4');
    expect(outputFilename({ title: '标题', page: 2, partTitle: '第二集', multipleParts: true, extension: 'mp4' })).toBe('标题 - P2 第二集.mp4');
    expect(outputFilename({ title: '标题', page: 1, partTitle: '第一集', multipleParts: false, extension: 'm4a' })).toBe('标题.m4a');
    expect(new TextEncoder().encode(safeFilename('中'.repeat(200), 'mp4').slice(0, -4)).length).toBeLessThanOrEqual(180);
  });

  it('reports a readable message when local temporary storage is exhausted', () => {
    expect(downloadErrorMessage(new DOMException('quota', 'QuotaExceededError'))).toContain('本地临时存储空间不足');
    expect(downloadErrorMessage(new Error('ordinary failure'))).toBe('ordinary failure');
  });
});
