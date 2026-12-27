/**
 * Renders the extension popup settings, version and release history. Manual installs can check for
 * new GitHub releases. The #release-check view requests the optional permission for a release-page
 * check and then runs that check.
 */
import { loadSettings, onSettingsChange, saveSettings, setSettingsMembership, REDESIGN_PAGES, REDESIGN_LABELS, type Settings, type Theme } from '../shared/settings';
import { RELEASE_LATEST, RELEASE_MIRROR, RELEASE_PERMISSION, newerRelease, releaseCheckMessage, requestReleaseCheck } from '../shared/releases';
import { BG_WALLPAPER_SUMMARY_KEY, type WallpaperSummary } from '../shared/wallpaper';
import { releaseHistory } from '../content/ui/release-history';

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;

function releaseLink(url: string, label: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = url;
  link.textContent = label;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function paint(s: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = s.theme === 'auto' ? '' : s.theme;
  root.style.setProperty('--margin-rk', String(s.radius / 100));
  root.style.setProperty('--accent', s.accent === 'pink' ? '#fb7299' : '#00aeec');
  $('#enabled').setAttribute('aria-checked', String(s.enabled));
  $('#watch').setAttribute('aria-checked', String(s.watch));
  const hours = s.updateInterval;
  $('#cycle').textContent = hours
    ? `更新提醒：${hours === 24 ? '每天' : hours === 168 ? '每周' : hours < 24 ? `每 ${hours} 小时` : `每 ${hours / 24} 天`}`
    : '更新提醒已关闭，可在设置里开启';
  document.querySelectorAll<HTMLButtonElement>('[data-page]').forEach(b => b.setAttribute('aria-checked', String(!s.pageOff.includes(b.dataset.page as typeof REDESIGN_PAGES[number]))));
  document.querySelectorAll<HTMLButtonElement>('#theme button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === s.theme)));
}

(async () => {
  if (location.hash === '#release-check') {
    const title = document.createElement('h1'), status = document.createElement('p'), button = document.createElement('button');
    const manual = releaseLink(RELEASE_LATEST, '直接查看官方发布页');
    title.textContent = '检查映间更新';
    status.setAttribute('role', 'status');
    status.textContent = 'GitHub 更新接口已限流。可授权映间读取官方发布页的版本号。';
    button.textContent = '授权并检查';
    button.disabled = true;
    document.body.replaceChildren(title, status, button, document.createElement('hr'), manual, ' · ', releaseLink(RELEASE_MIRROR, 'Gitee 镜像'));
    const settings = await loadSettings();
    if (!settings.enabled || !settings.privacyExternal) {
      status.textContent = '可选外部服务已关闭。';
      button.hidden = true;
      return;
    }
    if (await chrome.permissions.contains(RELEASE_PERMISSION)) button.textContent = '查询官方发布页';
    button.disabled = false;
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (!await chrome.permissions.request(RELEASE_PERMISSION)) {
          status.textContent = '未授权，可直接查看官方发布页。';
          return;
        }
        const result = await requestReleaseCheck('page');
        status.textContent = releaseCheckMessage(result, chrome.runtime.getManifest().version);
        manual.href = result.status === 'current' || result.status === 'cached' ? result.info.url : RELEASE_LATEST;
        if ((result.status === 'limited' || result.status === 'unavailable') && result.info) {
          status.append(' ', releaseLink(result.info.url, '上次确认的发布页'));
        }
      } catch { status.textContent = '检查失败，可直接查看官方发布页。'; }
      finally { button.disabled = false; }
    };
    return;
  }
  const manifest = chrome.runtime.getManifest();
  $('#release-history').append(releaseHistory());
  $('#ver').textContent = manifest.version_name || manifest.version;
  let s = await loadSettings();
  for (const page of REDESIGN_PAGES) {
    const row = document.createElement('div'); row.className = 'row';
    const label = document.createElement('span'); label.textContent = REDESIGN_LABELS[page];
    const button = document.createElement('button'); button.className = 'sw'; button.dataset.page = page;
    button.setAttribute('role', 'switch'); button.setAttribute('aria-label', `${REDESIGN_LABELS[page]}重设计`);
    button.onclick = async () => {
      button.disabled = true;
      try {
        s = await setSettingsMembership({ key: 'pageOff', item: page, included: button.getAttribute('aria-checked') === 'true' });
        paint(s);
      } catch (error) { console.error('[MARGIN] 保存页面开关失败', error); }
      finally { button.disabled = false; }
    };
    row.append(label, button); $('#pages').append(row);
  }
  paint(s);
  let saving = false;
  const changeSwitch = async (key: 'enabled' | 'watch') => {
    if (saving) return;
    saving = true;
    const button = $<HTMLButtonElement>(`#${key}`); button.disabled = true;
    try {
      s = await loadSettings();
      s = await saveSettings({ [key]: !s[key] }); paint(s);
    } catch (error) { console.error('[MARGIN] 保存开关失败', error); }
    finally { saving = false; button.disabled = false; }
  };
  $('#enabled').addEventListener('click', () => { void changeSwitch('enabled'); });
  $('#watch').addEventListener('click', () => { void changeSwitch('watch'); });
  $('#theme').addEventListener('click', async (e) => {
    const v = (e.target as HTMLElement).closest('button')?.dataset.v as Theme | undefined;
    if (!v) return;
    try {
      s = await saveSettings({ theme: v });
      paint(s);
    } catch {
      paint(s);
    }
  });
  onSettingsChange((next) => {
    s = next;
    paint(s);
  });
  const wpSub = document.getElementById('wpSub');
  const paintWp = (raw: unknown) => {
    if (!wpSub) return;
    const sum = raw && typeof raw === 'object' ? (raw as WallpaperSummary) : null;
    wpSub.textContent = sum?.count
      ? `已导入 ${sum.count} 项${sum.activeTitle ? ` · ${sum.activeTitle}` : ''}`
      : '本地视频 / Steam 431960';
  };
  void chrome.storage.local.get(BG_WALLPAPER_SUMMARY_KEY).then((r) => paintWp(r[BG_WALLPAPER_SUMMARY_KEY])).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[BG_WALLPAPER_SUMMARY_KEY]) paintWp(changes[BG_WALLPAPER_SUMMARY_KEY].newValue);
  });
  $('#openWallpaper').addEventListener('click', () => {
    void chrome.tabs.create({ url: chrome.runtime.getURL('wallpaper.html') }).catch(() => {
      void chrome.runtime.sendMessage({ margin: 'open-wallpaper-manager' }).catch(() => {});
    });
  });
  $('#openDownloads').addEventListener('click', () => {
    void (async () => {
      let target: { bvid: string; part: number } | undefined;
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          const reply = await chrome.tabs.sendMessage(tab.id, { margin: 'current-download-target' }) as {
            bvid?: unknown;
            part?: unknown;
          } | undefined;
          if (typeof reply?.bvid === 'string' && /^BV[0-9A-Za-z]{10}$/.test(reply.bvid)) {
            const part = Number(reply.part);
            target = {
              bvid: reply.bvid,
              part: Number.isInteger(part) && part > 0 && part <= 10000 ? part : 1,
            };
          }
        }
      } catch {
        // 当前标签不是 B 站视频页。
      }
      await chrome.runtime.sendMessage({ margin: 'open-download', ...(target ?? {}) }).catch(() => {});
    })();
  });
})();

// 手动安装（zip 解压）不会自动更新：没有 update_url 时，向 GitHub Releases 查询最新版本并提示。
// 从 Edge 加载项商店安装的版本带 update_url，由浏览器自动更新，不显示提示。
void (async () => {
  const mf = chrome.runtime.getManifest() as chrome.runtime.Manifest & { update_url?: string };
  if (location.hash === '#release-check' || mf.update_url) return;
  const result = await requestReleaseCheck('popup');
  if (result.status === 'disabled') return;
  if (result.status === 'current' || result.status === 'cached') {
    const { info } = result;
    if (!newerRelease(info.tag, mf.version)) return;
    const a = document.getElementById('upd') as HTMLAnchorElement;
    a.href = info.url;
    document.getElementById('updv')!.textContent = info.name || 'v' + info.tag;
    a.classList.add('on');
    return;
  }
  const status = $('#upd-status');
  status.replaceChildren(releaseCheckMessage(result, mf.version), ' ', releaseLink(RELEASE_LATEST, 'GitHub 最新正式版'), ' · ',
    releaseLink(RELEASE_MIRROR, 'Gitee 镜像'));
  if ('info' in result && result.info) status.append(' · ', releaseLink(result.info.url, '上次确认的发布页'));
  if (result.status === 'limited') {
    status.append(' · ', releaseLink(chrome.runtime.getURL('popup.html') + '#release-check', '通过官方发布页检查'));
  }
  status.hidden = false;
})();
