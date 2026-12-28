// 下载中心端到端测试：加载真实扩展，伪造 B 站接口和 CDN Range 响应，点击界面完成无损合流与浏览器落盘。
//   npm run build && node tests/download.mjs
import { chromium } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXT = resolve(process.env.DOWNLOAD_EXT || 'dist');
if (!existsSync(join(EXT, 'manifest.json'))) {
  console.error('dist/ 不存在，先 npm run build');
  process.exit(2);
}
if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 || spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status !== 0) {
  console.error('端到端下载测试需要 ffmpeg 和 ffprobe（只用于生成与检查测试样本）');
  process.exit(2);
}

const root = mkdtempSync(join(tmpdir(), 'margin-download-e2e-'));
const profile = join(root, 'profile');
const downloadDirectory = join(root, 'downloads');
const videoPath = join(root, 'video.m4s');
const audioPath = join(root, 'audio.m4s');
const run = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'pipe' });
run([
  '-f', 'lavfi', '-i', 'color=c=0x00aeec:s=320x180:r=24:d=1',
  '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
  '-f', 'mp4', videoPath,
]);
run([
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
  '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
  '-f', 'mp4', audioPath,
]);
const video = readFileSync(videoPath);
const audio = readFileSync(audioPath);
mkdirSync(downloadDirectory, { recursive: true });
const grantedExtension = join(root, 'granted-extension');
cpSync(EXT, grantedExtension, { recursive: true });
const grantedManifestPath = join(grantedExtension, 'manifest.json');
const grantedManifest = JSON.parse(readFileSync(grantedManifestPath, 'utf8'));
grantedManifest.permissions = [...new Set([...(grantedManifest.permissions || []), ...(grantedManifest.optional_permissions || [])])];
grantedManifest.host_permissions = [...new Set([...(grantedManifest.host_permissions || []), ...(grantedManifest.optional_host_permissions || [])])];
writeFileSync(grantedManifestPath, JSON.stringify(grantedManifest, null, 2) + '\n');
const binary = (bytes) => ({ status: 200, contentType: 'application/octet-stream', body: bytes });
let mediaRangeDelay = 350;
const jsonHeaders = (route) => {
  const origin = route.request().headers().origin;
  return {
    'Content-Type': 'application/json',
    ...(origin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
      : { 'Access-Control-Allow-Origin': '*' }),
  };
};
const rangeResponse = async (route, bytes) => {
  const value = route.request().headers().range || '';
  const match = /bytes=(\d+)-(\d*)/.exec(value);
  if (!match) return route.fulfill(binary(bytes));
  await new Promise((resolve) => setTimeout(resolve, mediaRangeDelay));
  const start = Number(match[1]);
  const end = Math.min(bytes.length - 1, Number(match[2] || bytes.length - 1));
  return route.fulfill({
    status: 206,
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Range': `bytes ${start}-${end}/${bytes.length}`,
      'Content-Length': String(end - start + 1),
    },
    body: bytes.subarray(start, end + 1),
  });
};
const mixin = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-';
const installDownloadRoutes = async (target) => {
  await target.route('https://api.bilibili.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/x/web-interface/nav')) {
      return route.fulfill({
        ...binary(JSON.stringify({
          code: -101,
          data: { wbi_img: { img_url: `https://i0.hdslb.com/bfs/wbi/${mixin}.png`, sub_url: `https://i0.hdslb.com/bfs/wbi/${mixin}.png` } },
        })),
        headers: jsonHeaders(route),
      });
    }
    if (url.pathname.endsWith('/x/web-interface/view')) {
      const secondVideo = url.searchParams.get('bvid') === 'BV1xx411c7mE';
      return route.fulfill({
        ...binary(JSON.stringify({
          code: 0,
          data: {
            bvid: secondVideo ? 'BV1xx411c7mE' : 'BV1xx411c7mD', aid: secondVideo ? 2 : 1,
            cid: secondVideo ? 200 : 100, title: secondVideo ? '队列第二个视频' : '下载测试视频', pic: '', duration: secondVideo ? 1 : 2,
            owner: { name: '测试 UP' },
            pages: secondVideo
              ? [{ cid: 200, page: 1, part: '正片', duration: 1 }]
              : [{ cid: 100, page: 1, part: '第一集', duration: 1 }, { cid: 101, page: 2, part: '第二集', duration: 1 }],
          },
        })),
        headers: jsonHeaders(route),
      });
    }
    if (url.pathname.endsWith('/x/player/wbi/playurl')) {
      return route.fulfill({
        ...binary(JSON.stringify({
          code: 0,
          data: {
            quality: 80,
            timelength: 1000,
            support_formats: [{ quality: 80, new_description: '1080P 高清' }],
            dash: {
              duration: 1,
              video: [{
                id: 80, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/video.m4s',
                backupUrl: ['https://upos-lcdn-cqgl01.solseed.cn/video.m4s'],
                bandwidth: 1000, codecs: 'avc1.64001e', width: 320, height: 180, frameRate: 24,
              }],
              audio: [{
                id: 30280, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/audio.m4s',
                backupUrl: ['https://zz13.yirujs.com/audio.m4s'],
                bandwidth: 96000, codecs: 'mp4a.40.2',
              }],
            },
          },
        })),
        headers: jsonHeaders(route),
      });
    }
    return route.abort();
  });
  await target.route('https://*.bilivideo.com/**', (route) => {
    return route.fulfill({ status: 403, body: 'expired test signature' });
  });
  await target.route('https://*.solseed.cn/**', (route) => rangeResponse(route, video));
  await target.route('https://*.yirujs.com/**', (route) => rangeResponse(route, audio));
};

const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${grantedExtension}`, `--load-extension=${grantedExtension}`],
});
let failed = false;
try {
  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const extensionId = new URL(sw.url()).host;
  await installDownloadRoutes(context);

  const page = await context.newPage();
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getDirectoryHandle('chosen-downloads', { create: true });
      return new Proxy(handle, {
        get(target, property) {
          if (property === 'queryPermission' || property === 'requestPermission') return async () => 'granted';
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadDirectory,
    eventsEnabled: true,
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('status of 403')) errors.push(`console: ${message.text()}`);
  });
  const showQueueView = async () => {
    await page.locator('#history-queue-tab').click();
    await page.waitForFunction(() => document.querySelector('#history-queue-tab')?.getAttribute('aria-selected') === 'true');
  };
  const showDoneView = async () => {
    await page.locator('#history-done-tab').click();
    await page.waitForFunction(() => document.querySelector('#history-done-tab')?.getAttribute('aria-selected') === 'true');
  };
  const clearCompleted = async () => {
    await showDoneView();
    await page.locator('#clear-done').click();
    await page.waitForSelector('.history-empty');
    await showQueueView();
  };
  const initialVideoUrl = 'https://www.bilibili.com/video/BV1xx411c7mD';
  await page.goto(`chrome-extension://${extensionId}/download.html?url=${encodeURIComponent(initialVideoUrl)}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#source:not([hidden])', { timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === '下载测试视频');
  if (!(await page.locator('#link').inputValue()).includes('BV1xx411c7mD')) throw new Error('从入口打开下载中心时没有把视频地址带入输入框');
  const title = await page.locator('#title').textContent();
  const quality = await page.locator('#quality option').first().textContent();
  if (title !== '下载测试视频' || !quality?.includes('1080P')) throw new Error(`解析结果不正确：${title} / ${quality}`);
  if (!await page.locator('#part-range-row').isVisible()) throw new Error('多 P 视频没有显示下载范围');
  if (await page.locator('#range-start').inputValue() !== '1' || await page.locator('#range-end').inputValue() !== '2') {
    throw new Error('多 P 视频的默认下载范围不是整个范围');
  }
  if (!(await page.locator('#range-summary').textContent())?.includes('整个合集')) {
    throw new Error('默认下载范围没有标明整个合集');
  }
  const rules = await page.evaluate(async () => chrome.declarativeNetRequest.getSessionRules());
  if (!rules.some((rule) => rule.action.requestHeaders?.some((header) => header.header.toLowerCase() === 'referer' && header.value === 'https://www.bilibili.com/'))) {
    throw new Error('下载中心没有安装媒体请求头规则');
  }
  await page.locator('#link').fill('https://www.bilibili.com/video/BV1xx411c7mD?p=2');
  await page.locator('#lookup').click();
  await page.waitForFunction(() => document.querySelector('#part')?.value === '101');
  if (!(await page.evaluate(() => location.search)).includes('p=2')) throw new Error('粘贴带 ?p=2 的链接后地址栏没有同步分 P');
  if (!(await page.locator('#link').inputValue()).includes('?p=2')) throw new Error('粘贴带 ?p=2 的链接后输入框没有同步分 P');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#part')?.value === '101', null, { timeout: 15_000 });
  await page.locator('#part').selectOption('100');
  await page.waitForFunction(() => !location.search.includes('p=2'));
  if ((await page.locator('#link').inputValue()).includes('?p=')) throw new Error('手动切换分 P 后输入框没有同步');
  await page.evaluate(() => {
    Object.defineProperty(navigator.storage, 'estimate', { configurable: true, value: async () => ({ quota: 1024, usage: 512 }) });
  });
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#boot-status')?.textContent?.includes('本地临时存储空间不足'));
  if (await page.locator('#history .task-row').count()) throw new Error('空间不足时不应创建下载任务');
  await page.evaluate(() => { delete navigator.storage.estimate; });
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled);
  const second = await context.newPage();
  await second.goto(`chrome-extension://${extensionId}/download.html`, { waitUntil: 'domcontentloaded' });
  await second.waitForFunction(() => document.querySelector('#boot-status')?.textContent?.includes('另一个标签页'));
  await second.close();
  await page.locator('#mode').selectOption('merged');
  await page.locator('#range-start').fill('2');
  await page.locator('#range-end').fill('2');
  if (!(await page.locator('#range-summary').textContent())?.includes('仅下载 P2')) {
    throw new Error('下载范围没有收窄为单个分 P');
  }

  await page.locator('#pick-destination').click();
  await page.waitForFunction(() => document.querySelector('#destination-name')?.textContent === 'chosen-downloads');
  await page.locator('#start').click();
  await page.waitForFunction(() => !document.querySelector('#history .task-row'), null, { timeout: 5_000 });
  await page.waitForFunction(() => document.querySelector('#active-status')?.textContent === '已完成', null, { timeout: 20_000 });
  const custom = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle('chosen-downloads');
    for await (const [name, handle] of directory) {
      if (handle.kind !== 'file') continue;
      const file = await handle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return { name, base64: btoa(binary) };
    }
    return null;
  });
  if (!custom) throw new Error('没有把成品保存到用户选择的文件夹');
  const customPath = join(root, 'custom-destination.mp4');
  writeFileSync(customPath, Buffer.from(custom.base64, 'base64'));
  const customProbe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', customPath,
  ], { encoding: 'utf8' }));
  if (customProbe.streams.map((stream) => stream.codec_type).sort().join(',') !== 'audio,video') {
    throw new Error(`自选文件夹中的输出文件不正确：${custom.name}`);
  }
  await page.waitForFunction(() => document.querySelector('#done-count')?.textContent === '1');
  if (await page.locator('#history .task-row').count()) throw new Error('已完成任务不应继续占据下载队列');
  await showDoneView();
  if (await page.locator('#history .task-row').count() !== 1) throw new Error('已完成视图没有展示完成任务');
  if (await page.locator('#clear-done').isHidden()) throw new Error('已完成视图没有显示清除按钮');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('chosen-downloads', { recursive: true });
  });
  await clearCompleted();
  await page.locator('#reset-destination').click();
  await page.waitForFunction(() => document.querySelector('#destination-name')?.textContent === '浏览器默认下载目录');

  await page.locator('#range-start').fill('1');
  await page.locator('#range-end').fill('2');
  await page.evaluate(() => {
    const button = document.querySelector('#start');
    button.click();
    setTimeout(() => button.click(), 50);
  });
  await page.locator('#link').fill('https://www.bilibili.com/video/BV1xx411c7mE');
  await page.locator('#lookup').click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === '队列第二个视频');
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled);
  if (await page.locator('#part-range-row').isVisible()) throw new Error('单 P 视频不应显示下载范围');
  await page.locator('#start').click();
  let downloads = [];
  let queueError = null;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    downloads = await page.evaluate(async () => (await chrome.downloads.search({})).map((item) => ({ filename: item.filename, state: item.state })));
    if (downloads.filter((item) => item.state === 'complete').length >= 3) break;
    await page.waitForTimeout(500);
  }
  if (downloads.filter((item) => item.state === 'complete').length < 3) {
    queueError = new Error('等待队列完成超时');
  }
  if (queueError) {
    const debug = await page.evaluate(() => ({
      status: document.querySelector('#active-status')?.textContent,
      phase: document.querySelector('#phase')?.textContent,
      history: document.querySelector('#history')?.textContent,
    }));
    throw new Error(`等待任务完成超时：${JSON.stringify({ ...debug, downloads })}；页面错误：${errors.join(' | ')}`, { cause: queueError });
  }
  const completed = downloads.filter((item) => item.state === 'complete');
  if (completed.length !== 3) throw new Error(`队列没有完成 3 个任务：${JSON.stringify(downloads)}`);
  for (const item of completed) {
    const probe = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', item.filename,
    ], { encoding: 'utf8' }));
    const kinds = probe.streams.map((stream) => stream.codec_type).sort().join(',');
    if (kinds !== 'audio,video' || !item.filename.endsWith('.mp4')) throw new Error(`输出文件不正确：${kinds} @ ${item.filename}`);
  }
  await page.waitForFunction(() => document.querySelector('#done-count')?.textContent === '3');
  if (await page.locator('#history .task-row').count()) throw new Error('多个已完成任务不应混入下载队列');
  if (errors.length) throw new Error(`下载中心发生页面错误：${errors.join('; ')}`);
  const leftover = await page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle('margin-downloads');
      const names = [];
      for await (const [name] of directory) names.push(name);
      return names;
    } catch {
      return [];
    }
  });
  if (leftover.length) throw new Error(`任务完成后仍残留临时目录：${leftover.join(', ')}`);
  const beforeRetryIds = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('margin-downloads', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('tasks', 'readwrite');
      tx.objectStore('tasks').put({
        id: 'failed-link-retry',
        bvid: 'BV1xx411c7mD',
        aid: 1,
        cid: 100,
        page: 1,
        partTitle: '第一集',
        title: '下载测试视频',
        owner: '测试 UP',
        multipleParts: true,
        duration: 1,
        qualityId: 80,
        videoCodecs: 'avc1.64001e',
        audioCodecs: 'mp4a.40.2',
        mode: 'merged',
        status: 'error',
        phase: '下载中断：媒体服务器连续连接失败',
        progress: 18,
        downloaded: 11,
        total: 29,
        outputName: '下载测试视频.mp4',
        error: '媒体服务器连续连接失败，请检查网络后重试',
        requiredOrigins: ['https://old.example/*'],
        createdAt: 1234,
        updatedAt: 2345,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const tasks = await new Promise((resolve, reject) => {
      const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return tasks.map((item) => item.id).sort();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#source:not([hidden])', { timeout: 15_000 });
  await page.locator('#link').fill('https://www.bilibili.com/video/BV1xx411c7mD');
  await page.locator('#lookup').click();
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === '下载测试视频'
    && document.querySelector('#part')?.value === '100');
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled);
  await page.locator('#mode').selectOption('merged');
  await page.locator('#range-start').fill('1');
  await page.locator('#range-end').fill('1');
  await page.locator('#start').click();
  let revived;
  const retryDeadline = Date.now() + 20_000;
  while (Date.now() < retryDeadline) {
    revived = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('margin-downloads', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const task = await new Promise((resolve, reject) => {
        const request = db.transaction('tasks', 'readonly').objectStore('tasks').get('failed-link-retry');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return task;
    });
    if (revived?.status === 'completed') break;
    await page.waitForTimeout(250);
  }
  if (revived?.status !== 'completed') {
    const debug = await page.evaluate(() => ({
      boot: document.querySelector('#boot-status')?.textContent,
      toast: document.querySelector('#toast')?.textContent,
      history: document.querySelector('#history')?.textContent,
      input: document.querySelector('#link')?.value,
      mode: document.querySelector('#mode')?.value,
      startDisabled: document.querySelector('#start')?.disabled,
      errors: [],
    }));
    throw new Error(`链接重新提交失败任务后没有自动完成：${JSON.stringify({ revived, debug, pageErrors: errors })}`);
  }
  if (revived.error || revived.requiredOrigins?.length) {
    throw new Error(`重新排队的失败任务仍残留失败状态：${JSON.stringify(revived)}`);
  }
  const afterRetryIds = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('margin-downloads', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tasks = await new Promise((resolve, reject) => {
      const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return tasks.map((item) => item.id).sort();
  });
  if (JSON.stringify(afterRetryIds) !== JSON.stringify(beforeRetryIds)) {
    throw new Error(`链接重新提交失败任务时新增了重复记录：${JSON.stringify({ beforeRetryIds, afterRetryIds })}`);
  }
  if (!(await page.locator('#boot-status').textContent())?.includes('失败任务已重新加入队列')) {
    throw new Error('链接重新提交失败任务后没有显示正确的重新入队提示');
  }
  if ((await page.evaluate(async () => chrome.downloads.search({})))
    .filter((item) => item.state === 'complete').length !== 4) {
    throw new Error('链接重新提交失败任务后没有生成新的成品文件');
  }
  await clearCompleted();
  await page.locator('#range-start').fill('2');
  await page.locator('#range-end').fill('1');
  await page.waitForFunction(() => document.querySelector('#start')?.disabled
    && document.querySelector('#start-hint')?.textContent?.includes('有效的起始 P'));
  if (!(await page.locator('#range-summary').textContent())?.includes('起始 P 不大于终止 P')) {
    throw new Error('无效下载范围没有显示校验错误');
  }
  await page.locator('#range-end').fill('2');
  await page.waitForFunction(() => !document.querySelector('#start')?.disabled);
  if (!(await page.locator('#range-summary').textContent())?.includes('仅下载 P2')) {
    throw new Error('范围校验恢复后没有更新下载范围');
  }
  const downloadsBeforeRange = (await page.evaluate(async () => chrome.downloads.search({})))
    .filter((item) => item.state === 'complete').length;
  await page.locator('#start').click();
  let rangeTasks = [];
  const rangeDeadline = Date.now() + 20_000;
  while (Date.now() < rangeDeadline) {
    rangeTasks = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('margin-downloads', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tasks = await new Promise((resolve, reject) => {
        const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return tasks;
    });
    if (rangeTasks.some((item) => item.status === 'completed')) break;
    await page.waitForTimeout(250);
  }
  if (rangeTasks.length !== 1 || rangeTasks[0].page !== 2 || rangeTasks[0].status !== 'completed') {
    throw new Error(`范围下载生成了错误的任务集合：${JSON.stringify(rangeTasks)}`);
  }
  const downloadsAfterRange = (await page.evaluate(async () => chrome.downloads.search({})))
    .filter((item) => item.state === 'complete').length;
  if (downloadsAfterRange !== downloadsBeforeRange + 1) {
    throw new Error(`范围下载的文件数量不正确：${downloadsBeforeRange} → ${downloadsAfterRange}`);
  }
  await clearCompleted();
  const downloadTabsBefore = context.pages().filter((item) => item.url().includes('/download.html'));
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'domcontentloaded' });
  await popupPage.evaluate(() => {
    chrome.tabs.query = async () => [{ id: 999999 }];
    chrome.tabs.sendMessage = async () => ({
      bvid: 'BV1xx411c7mE',
      part: 1,
      url: 'https://www.bilibili.com/video/BV1xx411c7mE',
    });
  });
  await popupPage.locator('#openDownloads').click();
  await page.waitForSelector('#route-notice:not([hidden])', { timeout: 3_000 });
  await page.waitForFunction(() => document.querySelector('#title')?.textContent === '队列第二个视频', null, { timeout: 15_000 });
  if (!(await page.locator('#link').inputValue()).includes('BV1xx411c7mE')) {
    throw new Error('路由到已有下载页后没有填入新视频地址');
  }
  if (!(await page.locator('#route-notice-text').textContent())?.includes('不会自动加入下载队列')) {
    throw new Error('已有下载页的提示内容不正确');
  }
  if (!await page.locator('.history-empty').count()) {
    throw new Error('路由到已有下载页后不应自动加入下载队列');
  }
  const downloadTabsAfter = context.pages().filter((item) => item.url().includes('/download.html'));
  if (downloadTabsAfter.length !== downloadTabsBefore.length) {
    throw new Error(`已有下载页时仍然新建了标签页：${downloadTabsBefore.length} → ${downloadTabsAfter.length}`);
  }
  const activeTabIds = await page.evaluate(async () => (await chrome.tabs.query({ active: true })).map((item) => item.id));
  const currentTabId = await page.evaluate(async () => (await chrome.tabs.getCurrent())?.id);
  if (!activeTabIds.includes(currentTabId)) {
    throw new Error('复用已有下载页后没有把它切到前台');
  }
  await popupPage.close();
  const seeded = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('margin-downloads', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const base = Date.now() + 100_000;
    const make = (id, status, createdAt, title) => ({
      id, bvid: 'BV1xx411c7mD', aid: 1, cid: 100, page: 1, partTitle: '第一集', title, owner: '测试 UP',
      multipleParts: true, duration: 1, qualityId: 80, videoCodecs: 'avc1.64001e', audioCodecs: 'mp4a.40.2',
      mode: 'merged', status, phase: status === 'paused' ? '已暂停' : '等待开始', progress: 0, downloaded: 0, total: 0,
      outputName: '', error: '', createdAt, updatedAt: createdAt,
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('tasks', 'readwrite');
      const store = tx.objectStore('tasks');
      store.put(make('paused-head', 'paused', base, '暂停队首任务'));
      for (let i = 0; i < 100; i++) store.put(make(`queued-${i}`, 'queued', base + i + 1, `等待任务${i + 1}`));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#queue-summary')?.textContent?.includes('队列已暂停'), null, { timeout: 15_000 });
  const firstRow = page.locator('#history .task-row').first();
  if (!(await firstRow.locator('h3').textContent())?.includes('暂停队首任务')) throw new Error('暂停的阻塞队首没有置顶');
  if (!await firstRow.getByRole('button', { name: '继续下载' }).count()) throw new Error('置顶的暂停任务没有“继续下载”按钮');
  if (!await page.locator('.history-more').count()) throw new Error('历史任务超过一页时没有展开更多按钮');
  const rowByTitle = (title) => page.locator('#history .task-row').filter({
    has: page.locator('h3', { hasText: new RegExp(`${title}$`) }),
  });
  await rowByTitle('等待任务2').locator('.drag-handle').dragTo(rowByTitle('等待任务1'), {
    targetPosition: { x: 24, y: 5 },
  });
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#history .task-row')];
    return rows[1]?.textContent?.includes('等待任务2') && rows[2]?.textContent?.includes('等待任务1');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#queue-summary')?.textContent?.includes('队列已暂停'), null, { timeout: 15_000 });
  const persistedFirstRow = page.locator('#history .task-row').first();
  const persistedRows = page.locator('#history .task-row');
  if (!(await persistedRows.nth(1).locator('h3').textContent())?.includes('等待任务2')
    || !(await persistedRows.nth(2).locator('h3').textContent())?.includes('等待任务1')) {
    throw new Error('拖动后的下载顺序没有持久化');
  }
  await persistedFirstRow.getByRole('button', { name: '继续下载' }).click();
  await page.waitForSelector('#pause:not([hidden])', { timeout: 10_000 });
  await page.locator('#pause').click();
  await page.waitForFunction(() => document.querySelector('#active-status')?.textContent === '已暂停', null, { timeout: 15_000 });
  const remaining = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('margin-downloads', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tasks = await new Promise((resolve, reject) => {
      const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return tasks.filter((task) => task.status === 'queued').length;
  });
  if (remaining !== 100) throw new Error(`再次暂停队首后其余等待任务数量不对：${remaining}`);
  mediaRangeDelay = 3_000;
  await page.locator('#history .task-row').first().getByRole('button', { name: '继续下载' }).click();
  await page.waitForSelector('#pause:not([hidden])', { timeout: 10_000 });
  await page.waitForFunction(() => !document.querySelector('#active-select-wrap')?.hidden);
  if (!await page.locator('#queue-batch-bar').isVisible()) throw new Error('待下载队列没有显示批量操作栏');
  await page.locator('#history .task-select').first().check();
  if (!(await page.locator('#queue-selection-summary').textContent())?.includes('已选 1 / 101')) {
    throw new Error('单个任务勾选后的批量选择数量不正确');
  }
  const partialSelection = await page.locator('#queue-select-all').evaluate((checkbox) => ({
    checked: checkbox.checked,
    indeterminate: checkbox.indeterminate,
  }));
  if (partialSelection.checked || !partialSelection.indeterminate) {
    throw new Error('部分勾选时全选框没有进入半选状态');
  }
  await page.locator('#queue-select-all').check();
  if (!(await page.locator('#queue-selection-summary').textContent())?.includes('已选 101 / 101')) {
    throw new Error('全选没有覆盖分页和当前任务');
  }
  if (!await page.locator('#active-select').isChecked()) throw new Error('全选没有包含当前任务');
  await page.locator('#cancel-selected').click();
  await page.waitForSelector('#batch-cancel-dialog[open]');
  if (!(await page.locator('#batch-cancel-copy').textContent())?.includes('101')) {
    throw new Error('批量取消确认框没有显示正确数量');
  }
  await page.locator('#batch-cancel-confirm').click();
  try {
    await page.waitForFunction(() => document.querySelector('#active')?.hidden
      && document.querySelector('.history-empty')?.textContent?.includes('当前没有待下载任务'), null, { timeout: 15_000 });
  } catch (error) {
    const debug = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('margin-downloads', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tasks = await new Promise((resolve, reject) => {
        const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return {
        activeHidden: document.querySelector('#active')?.hidden,
        activeTitle: document.querySelector('#active-title')?.textContent,
        activeStatus: document.querySelector('#active-status')?.textContent,
        historyText: document.querySelector('#history')?.textContent,
        selection: document.querySelector('#queue-selection-summary')?.textContent,
        tasks: tasks.map((task) => ({ id: task.id, status: task.status })),
      };
    });
    throw new Error(`批量取消没有完成：${JSON.stringify(debug)}`, { cause: error });
  }
  let remainingAfterBatch = 1;
  const batchDeadline = Date.now() + 10_000;
  while (Date.now() < batchDeadline) {
    remainingAfterBatch = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('margin-downloads', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tasks = await new Promise((resolve, reject) => {
        const request = db.transaction('tasks', 'readonly').objectStore('tasks').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return tasks.length;
    });
    if (!remainingAfterBatch) break;
    await page.waitForTimeout(200);
  }
  if (remainingAfterBatch) throw new Error(`批量取消后仍残留 ${remainingAfterBatch} 条任务记录`);
  const batchLeftovers = await page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle('margin-downloads');
      const names = [];
      for await (const [name] of directory) names.push(name);
      return names;
    } catch {
      return [];
    }
  });
  if (batchLeftovers.length) throw new Error(`批量取消后仍残留临时目录：${batchLeftovers.join(', ')}`);
  mediaRangeDelay = 350;
  await page.close();
  await new Promise((resolve) => setTimeout(resolve, 500));
  const staleRules = await sw.evaluate(async () => chrome.declarativeNetRequest.getSessionRules());
  if (staleRules.some((rule) => rule.id === 7202601)) throw new Error('下载中心关闭后仍残留 DNR 会话规则');
  const fallbackOpener = await context.newPage();
  await fallbackOpener.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'domcontentloaded' });
  const fallbackEvent = context.waitForEvent('page');
  const fallbackReply = await fallbackOpener.evaluate(() => chrome.runtime.sendMessage({
    margin: 'open-download',
    bvid: 'BV1xx411c7mD',
    part: 2,
  }));
  if (!fallbackReply?.ok || fallbackReply.reused !== false) {
    throw new Error(`没有下载页时没有新建标签页：${JSON.stringify(fallbackReply)}`);
  }
  const fallbackPage = await fallbackEvent;
  await fallbackPage.waitForLoadState('domcontentloaded');
  await fallbackPage.waitForFunction(() => document.querySelector('#part')?.value === '101', null, { timeout: 15_000 });
  if (!(await fallbackPage.locator('#link').inputValue()).includes('BV1xx411c7mD?p=2')) {
    throw new Error('没有下载页时新开的下载页没有带入分 P 地址');
  }
  await fallbackPage.close();
  await fallbackOpener.close();

  const denialProfile = join(root, 'denial-profile');
  const denialContext = await chromium.launchPersistentContext(denialProfile, {
    channel: 'chromium',
    headless: true,
    args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    let denialSw = denialContext.serviceWorkers()[0];
    if (!denialSw) denialSw = await denialContext.waitForEvent('serviceworker', { timeout: 10_000 });
    await installDownloadRoutes(denialContext);
    await denialContext.route('https://www.bilibili.com/video/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>mock video</body></html>' }));
    const videoTab = await denialContext.newPage();
    await videoTab.goto('https://www.bilibili.com/video/BV1g1Ufz4EYQ?p=2&vd_source=test');
    await videoTab.waitForTimeout(1500);
    const denialPage = await denialContext.newPage();
    await denialPage.goto(`chrome-extension://${new URL(denialSw.url()).host}/download.html`, { waitUntil: 'domcontentloaded' });
    await denialPage.waitForFunction(() => document.querySelector('#boot-status')?.textContent?.includes('首次使用下载中心'));
    const prefilled = await denialPage.locator('#link').inputValue();
    if (!prefilled.includes('BV1g1Ufz4EYQ') || !prefilled.includes('p=2')) throw new Error('直接打开下载中心时没有预填已打开的视频地址');
    const denialPopup = await denialContext.newPage();
    await denialPopup.goto(`chrome-extension://${new URL(denialSw.url()).host}/popup.html`, { waitUntil: 'domcontentloaded' });
    await denialPopup.evaluate(() => {
      chrome.tabs.query = async () => [{ id: 888888 }];
      chrome.tabs.sendMessage = async () => ({ bvid: 'BV1xx411c7mE', part: 1, url: 'https://www.bilibili.com/video/BV1xx411c7mE' });
    });
    await denialPopup.locator('#openDownloads').click();
    await denialPage.waitForFunction(() => document.querySelector('#link')?.value.includes('BV1xx411c7mE'));
    try {
      await denialPage.waitForFunction(() => document.querySelector('#route-notice-text')?.textContent?.includes('点击“解析”并授权'), null, { timeout: 5_000 });
    } catch (error) {
      const debug = await denialPage.evaluate(async () => ({
        notice: document.querySelector('#route-notice-text')?.textContent,
        boot: document.querySelector('#boot-status')?.textContent,
        sourceHidden: document.querySelector('#source')?.hidden,
        granted: await chrome.permissions.contains({
          permissions: ['downloads', 'declarativeNetRequestWithHostAccess'],
          origins: ['https://*/*'],
        }),
      }));
      throw new Error(`未授权路由提示不正确：${JSON.stringify(debug)}`, { cause: error });
    }
    if (await denialPage.locator('#source:not([hidden])').count()) {
      throw new Error('未授权时路由到下载页不应自动请求权限或开始解析');
    }
    await denialPopup.close();
    await denialPage.evaluate(() => {
      window.__downloadPermissionState = { granted: false, requests: 0, dnrAdds: 0 };
      chrome.permissions.contains = async () => window.__downloadPermissionState.granted;
      chrome.permissions.request = async (request) => {
        window.__downloadPermissionRequest = request;
        window.__downloadPermissionState.requests++;
        return false;
      };
      Object.defineProperty(chrome, 'declarativeNetRequest', {
        configurable: true,
        value: {
          updateSessionRules: async (rules) => {
            if (!rules.addRules?.length) return;
            window.__downloadPermissionState.dnrAdds++;
            if (window.__downloadPermissionState.dnrAdds < 3) throw new Error('permission not propagated yet');
          },
        },
      });
    });
    await denialPage.locator('#lookup').click();
    await denialPage.waitForFunction(() => document.querySelector('#boot-status')?.textContent?.includes('需要允许'));
    const requested = await denialPage.evaluate(() => window.__downloadPermissionRequest);
    if (!requested?.origins?.includes('https://*/*')) throw new Error('权限请求必须使用清单中声明的完整 https://*/* 模式');
    if (await denialPage.locator('#source:not([hidden])').count()) throw new Error('拒绝授权后仍然解析了视频');
    await denialPage.evaluate(() => {
      window.__downloadPermissionState.granted = true;
      window.__downloadPermissionState.requests = 0;
    });
    await denialPage.locator('#lookup').click();
    await denialPage.waitForFunction(() => document.querySelector('#title')?.textContent === '队列第二个视频', null, { timeout: 15_000 });
    const recovered = await denialPage.evaluate(() => window.__downloadPermissionState);
    if (recovered.requests !== 0) throw new Error('权限已生效时点击解析仍然重复请求权限');
    if (recovered.dnrAdds !== 0) throw new Error('解析视频不应被媒体请求规则安装阻塞');
    await denialPage.locator('#start').click();
    await denialPage.waitForFunction(() => document.querySelector('#active-title')?.textContent?.includes('队列第二个视频'), null, { timeout: 10_000 });
    const afterStart = await denialPage.evaluate(() => window.__downloadPermissionState);
    if (afterStart.dnrAdds !== 3) throw new Error(`加入队列时媒体请求规则没有重试安装：${afterStart.dnrAdds}`);
    if (afterStart.requests !== 0) {
      throw new Error('授权后加入下载队列仍被旧权限状态阻塞');
    }
  } finally {
    await denialContext.close();
  }
  const grantProfile = join(root, 'grant-profile');
  const grantContext = await chromium.launchPersistentContext(grantProfile, {
    channel: 'chromium',
    headless: true,
    args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    let grantSw = grantContext.serviceWorkers()[0];
    if (!grantSw) grantSw = await grantContext.waitForEvent('serviceworker', { timeout: 10_000 });
    await installDownloadRoutes(grantContext);
    await grantContext.addInitScript(() => {
      if (!location.protocol.startsWith('chrome-extension:')) return;
      const key = '__downloadGrantTestState';
      let state = { granted: false, requests: 0, dnrAdds: 0 };
      try {
        state = JSON.parse(sessionStorage.getItem(key) || 'null') || state;
      } catch {}
      window.__downloadPermissionState = state;
      const save = () => sessionStorage.setItem(key, JSON.stringify(state));
      chrome.permissions.contains = async () => state.granted;
      chrome.permissions.request = async () => {
        state.granted = true;
        state.requests++;
        save();
        return true;
      };
      Object.defineProperty(chrome, 'declarativeNetRequest', {
        configurable: true,
        value: {
          updateSessionRules: async (rules) => {
            if (!rules.addRules?.length) return;
            state.dnrAdds++;
            save();
          },
        },
      });
    });
    const grantPage = await grantContext.newPage();
    await grantPage.goto(`chrome-extension://${new URL(grantSw.url()).host}/download.html`, { waitUntil: 'domcontentloaded' });
    await grantPage.waitForSelector('#link');
    await grantPage.locator('#link').fill('https://www.bilibili.com/video/BV1xx411c7mE');
    const reloaded = grantPage.waitForEvent('load');
    await grantPage.locator('#lookup').click();
    await reloaded;
    await grantPage.waitForFunction(() => document.querySelector('#title')?.textContent === '队列第二个视频', null, { timeout: 15_000 });
    const grantState = await grantPage.evaluate(() => ({
      ...window.__downloadPermissionState,
      resume: sessionStorage.getItem('margin-download-resume-parse'),
    }));
    if (grantState.requests !== 1) throw new Error(`首次授权后没有自动刷新并继续：${JSON.stringify(grantState)}`);
    if (grantState.dnrAdds < 1) throw new Error(`刷新下载页后没有安装媒体请求规则：${JSON.stringify(grantState)}`);
    if (grantState.resume !== null) throw new Error('刷新后没有清理待解析链接');
    await grantPage.locator('#start').click();
    await grantPage.waitForFunction(() => document.querySelector('#active-title')?.textContent?.includes('队列第二个视频'), null, { timeout: 10_000 });
    if ((await grantPage.evaluate(() => window.__downloadPermissionState.requests)) !== 1) {
      throw new Error('首次授权刷新后加入队列仍再次请求权限');
    }
  } finally {
    await grantContext.close();
  }
  console.log(`PASS download e2e: part ranges, failed retry, existing tab routing, queue tabs/drag reorder, batch cancel, permission recovery, custom folder, 3 downloads, paused head (${seeded})`);
} catch (error) {
  failed = true;
  console.error(`FAIL download e2e: ${error instanceof Error ? error.stack || error.message : error}`);
} finally {
  await context.close();
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
