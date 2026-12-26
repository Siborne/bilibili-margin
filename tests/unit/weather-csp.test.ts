import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.json', import.meta.url), 'utf8'));
const policy = new Map<string, string[]>(manifest.content_security_policy.extension_pages.split(';').map((part: string) => { const [name, ...values] = part.trim().split(/\s+/); return [name, values]; }));
describe('weather CSP recovery', () => {
  it('allows only explicit weather, API and Bilibili media endpoints', () => {
    const allowed = new Set(policy.get('connect-src'));
    for (const endpoint of ['https://app.bilibili.com', 'https://api.github.com', 'https://github.com', 'https://ipwho.is', 'https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com', 'https://www.nmc.cn']) {
      expect(allowed.has(endpoint)).toBe(true);
    }
    expect(allowed.has('https:')).toBe(false);
    expect(allowed.has('*')).toBe(false);
    expect([...allowed].every((source) => source === "'self'" || source.startsWith('https://'))).toBe(true);
  });
  it('keeps script restrictions and grants only the download-specific extras', () => {
    expect(policy.get('script-src')).toEqual(["'self'"]); expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(manifest.permissions).toEqual(['storage', 'alarms', 'downloads', 'unlimitedStorage', 'declarativeNetRequestWithHostAccess']);
    expect(manifest.permissions).not.toContain('geolocation');
    expect(manifest.permissions).not.toContain('notifications');
    expect(manifest.host_permissions).toEqual([
      'https://app.bilibili.com/*',
      'https://api.bilibili.com/*',
      'https://*.bilivideo.com/*',
      'https://*.bilivideo.cn/*',
      'https://*.biliapi.net/*',
      'https://*.akamaized.net/*',
      'https://*.szbdyd.com/*',
      'https://*.mountaintoys.cn/*',
      'https://*.ourdvsss.com/*',
      'https://*.hdslb.com/*',
    ]);
    expect(manifest.optional_host_permissions).toEqual(['https://github.com/*']);
  });
});
