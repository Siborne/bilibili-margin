import { describe, expect, it } from 'vitest';
import { originsFromUrls } from '../../src/download/engine';

describe('download origin collection', () => {
  it('collects unique HTTPS host patterns from returned CDN nodes, ignoring ports', () => {
    expect(originsFromUrls([
      'https://upos-lcdn-cqgl01.solseed.cn:4483/a.m4s?token=1',
      'https://zz13.yirujs.com/b.m4s',
      'https://upos-lcdn-cqgl01.solseed.cn:8082/c.m4s',
      'http://insecure.example/d.m4s',
      'https://excluded.example/e.m4s',
    ])).toEqual([
      'https://upos-lcdn-cqgl01.solseed.cn/*',
      'https://zz13.yirujs.com/*',
      'https://excluded.example/*',
    ]);
  });
});
