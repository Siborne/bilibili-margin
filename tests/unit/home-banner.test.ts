import { describe, expect, it } from 'vitest';
import { normalizeHomeBanner } from '../../src/content/api/home-banner';

describe('normalizeHomeBanner', () => {
  it('补齐 https 并保留 banner、季节 Logo、活动名称和链接', () => {
    const data = normalizeHomeBanner({
      name: '  点击进入  年度报告 ',
      pic: '//i0.hdslb.com/bfs/archive/banner.png',
      litpic: 'http://i0.hdslb.com/bfs/archive/logo.png',
      url: '//www.bilibili.com/blackboard/era/tm2026.html',
    });
    expect(data).toEqual({
      name: '点击进入 年度报告',
      pic: 'https://i0.hdslb.com/bfs/archive/banner.png',
      litpic: 'https://i0.hdslb.com/bfs/archive/logo.png',
      url: 'https://www.bilibili.com/blackboard/era/tm2026.html',
    });
  });

  it('没有可用图片时忽略，危险协议被丢弃', () => {
    expect(normalizeHomeBanner(null)).toBeNull();
    expect(normalizeHomeBanner({ pic: '', litpic: '' })).toBeNull();
    expect(normalizeHomeBanner({ pic: 'javascript:alert(1)', litpic: '' })).toBeNull();
    expect(normalizeHomeBanner({ pic: 'https://i0.hdslb.com/banner.png', url: 'javascript:alert(1)' }))
      .toMatchObject({ url: '' });
  });

  it('只有季节 Logo 或只有 Banner 时仍可使用', () => {
    expect(normalizeHomeBanner({ litpic: 'https://i0.hdslb.com/logo.png' })).toMatchObject({
      pic: '', litpic: 'https://i0.hdslb.com/logo.png',
    });
    expect(normalizeHomeBanner({ pic: 'https://i0.hdslb.com/banner.png' })).toMatchObject({
      pic: 'https://i0.hdslb.com/banner.png', litpic: '',
    });
  });
});
