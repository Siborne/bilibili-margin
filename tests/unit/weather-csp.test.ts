import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.json', import.meta.url), 'utf8'));
const policy = new Map<string, string[]>(manifest.content_security_policy.extension_pages.split(';').map((part: string) => { const [name, ...values] = part.trim().split(/\s+/); return [name, values]; }));
describe('weather CSP and download permissions', () => {
  it('allows HTTPS for dynamic Bilibili CDN origins without allowing HTTP', () => {
    expect(new Set(policy.get('connect-src'))).toEqual(new Set(["'self'", 'https:']));
    expect(policy.get('connect-src')).not.toContain('http:');
    expect(policy.get('connect-src')).not.toContain('*');
  });
  it('keeps install-time permissions minimal and makes download permissions optional', () => {
    expect(policy.get('script-src')).toEqual(["'self'"]); expect(policy.get('object-src')).toEqual(["'none'"]);
    expect(manifest.permissions).toEqual(['storage', 'alarms']);
    expect(manifest.optional_permissions).toEqual(['downloads', 'declarativeNetRequestWithHostAccess']);
    expect(manifest.permissions).not.toContain('geolocation');
    expect(manifest.permissions).not.toContain('notifications');
    expect(manifest.host_permissions).toEqual(['https://app.bilibili.com/*']);
    expect(manifest.optional_host_permissions).toEqual(['https://github.com/*', 'https://*/*']);
  });
});
