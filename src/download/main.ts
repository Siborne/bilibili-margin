import {
  bvidFromInput,
  getPlayFormats,
  getVideoInfo,
  pageFromInput,
  type VideoInfo,
} from './bili';
import { buildDownload, MediaPermissionError, type DownloadProgress } from './engine';
import {
  defaultAudio,
  defaultQualityId,
  downloadErrorMessage,
  formatBytes,
  formatDuration,
  outputFilename,
  type MediaFormats,
  type QualityOption,
} from './format';
import {
  clearTaskDirectory,
  clearDownloadDirectory,
  listTasks,
  loadDownloadDirectory,
  removeTask,
  removeTasks,
  saveQueueOrders,
  saveTask,
  saveTasks,
  saveDownloadDirectory,
  type DownloadMode,
  type DownloadStatus,
  type DownloadTask,
} from './storage';
import { nextQueueOrder, pendingTasksInOrder, planEnqueue, planQueueReorder, queueRank } from './queue';

const byId = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`缺少页面元素 #${id}`);
  return node as T;
};

const input = byId<HTMLInputElement>('link');
const lookup = byId<HTMLButtonElement>('lookup');
const bootStatus = byId<HTMLParagraphElement>('boot-status');
const source = byId<HTMLElement>('source');
const cover = byId<HTMLImageElement>('cover');
const title = byId<HTMLHeadingElement>('title');
const meta = byId<HTMLParagraphElement>('meta');
const partSelect = byId<HTMLSelectElement>('part');
const qualitySelect = byId<HTMLSelectElement>('quality');
const modeSelect = byId<HTMLSelectElement>('mode');
const estimate = byId<HTMLParagraphElement>('estimate');
const partRangeRow = byId<HTMLElement>('part-range-row');
const rangeStartInput = byId<HTMLInputElement>('range-start');
const rangeEndInput = byId<HTMLInputElement>('range-end');
const rangeSummary = byId<HTMLElement>('range-summary');
const startButton = byId<HTMLButtonElement>('start');
const startHint = byId<HTMLSpanElement>('start-hint');
const active = byId<HTMLElement>('active');
const activeTitle = byId<HTMLHeadingElement>('active-title');
const activeStatus = byId<HTMLSpanElement>('active-status');
const activeSelectWrap = byId<HTMLElement>('active-select-wrap');
const activeSelect = byId<HTMLInputElement>('active-select');
const bar = byId<HTMLElement>('bar');
const phase = byId<HTMLSpanElement>('phase');
const amount = byId<HTMLSpanElement>('amount');
const pauseButton = byId<HTMLButtonElement>('pause');
const cancelButton = byId<HTMLButtonElement>('cancel');
const historyList = byId<HTMLElement>('history');
const historyTitle = byId<HTMLHeadingElement>('history-title');
const queueTab = byId<HTMLButtonElement>('history-queue-tab');
const doneTab = byId<HTMLButtonElement>('history-done-tab');
const queueCount = byId<HTMLElement>('queue-count');
const doneCount = byId<HTMLElement>('done-count');
const queueBatchBar = byId<HTMLElement>('queue-batch-bar');
const queueSelectAll = byId<HTMLInputElement>('queue-select-all');
const queueSelectionSummary = byId<HTMLElement>('queue-selection-summary');
const cancelSelected = byId<HTMLButtonElement>('cancel-selected');
const batchCancelDialog = byId<HTMLDialogElement>('batch-cancel-dialog');
const batchCancelCopy = byId<HTMLElement>('batch-cancel-copy');
const batchCancelDismiss = byId<HTMLButtonElement>('batch-cancel-dismiss');
const batchCancelConfirm = byId<HTMLButtonElement>('batch-cancel-confirm');
const queueSummary = byId<HTMLParagraphElement>('queue-summary');
const clearDone = byId<HTMLButtonElement>('clear-done');
const toastNode = byId<HTMLElement>('toast');
const routeNotice = byId<HTMLElement>('route-notice');
const routeNoticeTitle = byId<HTMLElement>('route-notice-title');
const routeNoticeText = byId<HTMLElement>('route-notice-text');
const routeNoticeClose = byId<HTMLButtonElement>('route-notice-close');
const destinationName = byId<HTMLElement>('destination-name');
const destinationNote = byId<HTMLParagraphElement>('destination-note');
const pickDestination = byId<HTMLButtonElement>('pick-destination');
const resetDestination = byId<HTMLButtonElement>('reset-destination');

let currentInfo: VideoInfo | null = null;
let currentCid = 0;
let currentFormats: MediaFormats | null = null;
let loadController: AbortController | null = null;
let activeTask: DownloadTask | null = null;
let activeController: AbortController | null = null;
let cancelRequested = false;
let pumping = false;
let submitting = false;
let historyView: 'queue' | 'done' = 'queue';
let queueLimit = 50;
let doneLimit = 50;
let dragTaskId = '';
let dropRow: HTMLElement | null = null;
let reorderBusy = false;
let batchCancelBusy = false;
let batchCancelResolve: ((confirmed: boolean) => void) | null = null;
let toastTimer = 0;
let destinationDirectory: FileSystemDirectoryHandle | null = null;
const mediaHeaderRuleId = 7202601;
const downloadPermissions: chrome.runtime.ManifestPermission[] = ['downloads', 'declarativeNetRequestWithHostAccess'];
const downloadOriginPattern = ['https://*/*'];
type DownloadPermissionResult = 'ready' | 'granted' | 'denied';
const RESUME_PARSE_KEY = 'margin-download-resume-parse';
let downloadPermissionReady = false;
let mediaHeadersInstalled = false;
let mediaHeaderInstall: Promise<boolean> | null = null;
let permissionFlow: Promise<DownloadPermissionResult> | null = null;
let permissionReloadScheduled = false;
let ownsDownloadCenter = false;
let downloadTabIdentity: Promise<{ tabId?: number; windowId?: number }> = Promise.resolve({});
let routeListenerInstalled = false;
let routeSequence = 0;
let routeNoticeTimer = 0;
const selectedTaskIds = new Set<string>();
let selectableTaskIds: string[] = [];

interface PermissionDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
}

function acquireSingleInstance(): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    void navigator.locks.request('margin-download-center', { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return;
      }
      resolve(true);
      return new Promise<void>(() => {});
    });
  });
}

function sleep(delay: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, delay));
}

async function installMediaRequestHeaders(): Promise<boolean> {
  let tabId: number | undefined;
  try {
    tabId = (await chrome.tabs.getCurrent())?.id;
  } catch {}
  if (!tabId) {
    mediaHeadersInstalled = false;
    return false;
  }
  for (const delay of [0, 200, 600]) {
    if (delay) await sleep(delay);
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [mediaHeaderRuleId],
        addRules: [{
          id: mediaHeaderRuleId,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Referer', operation: 'set', value: 'https://www.bilibili.com/' },
              { header: 'Origin', operation: 'set', value: 'https://www.bilibili.com' },
            ],
          },
          condition: {
            tabIds: [tabId],
            resourceTypes: ['xmlhttprequest', 'media', 'other'],
          },
        }],
      });
      mediaHeadersInstalled = true;
      return true;
    } catch {}
  }
  mediaHeadersInstalled = false;
  return false;
}

function ensureMediaRequestHeaders(): Promise<boolean> {
  if (mediaHeadersInstalled) return Promise.resolve(true);
  if (mediaHeaderInstall) return mediaHeaderInstall;
  const pending = installMediaRequestHeaders().finally(() => { mediaHeaderInstall = null; });
  mediaHeaderInstall = pending;
  return pending;
}

function removeMediaRequestHeaders(): void {
  mediaHeadersInstalled = false;
  try {
    void chrome.declarativeNetRequest?.updateSessionRules?.({ removeRuleIds: [mediaHeaderRuleId] })?.catch(() => {});
  } catch {}
}

async function hasDownloadPermissions(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: downloadPermissions, origins: downloadOriginPattern });
  } catch {
    return false;
  }
}

async function clearStaleOptionalOrigins(): Promise<void> {
  try {
    const manifest = chrome.runtime.getManifest();
    const keep = new Set<string>([...(manifest.host_permissions ?? [])]);
    for (const script of manifest.content_scripts ?? []) {
      for (const match of script.matches ?? []) keep.add(match);
    }
    const all = await chrome.permissions.getAll();
    const stale = (all.origins ?? []).filter((origin) => !keep.has(origin) && origin !== 'https://*/*' && origin !== 'https://github.com/*');
    if (stale.length) await chrome.permissions.remove({ origins: stale });
  } catch {
    // 旧授权清理失败不阻塞当前申请。
  }
}

async function syncDownloadPermissions(): Promise<boolean> {
  const granted = await hasDownloadPermissions();
  downloadPermissionReady = granted;
  if (!granted) {
    mediaHeadersInstalled = false;
    try {
      void chrome.declarativeNetRequest?.updateSessionRules?.({ removeRuleIds: [mediaHeaderRuleId] })?.catch(() => {});
    } catch {}
    return false;
  }
  await ensureMediaRequestHeaders();
  return true;
}

async function ensureDownloadPermissions(): Promise<DownloadPermissionResult> {
  if (permissionFlow) return permissionFlow;
  const run = (async (): Promise<DownloadPermissionResult> => {
    let granted = await hasDownloadPermissions();
    downloadPermissionReady = granted;
    if (granted) return 'ready';
    let requested = false;
    try {
      requested = await chrome.permissions.request({ permissions: downloadPermissions, origins: downloadOriginPattern });
    } catch {}
    if (requested) {
      downloadPermissionReady = true;
      return 'granted';
    }
    granted = await hasDownloadPermissions();
    downloadPermissionReady = granted;
    if (!granted) mediaHeadersInstalled = false;
    return granted ? 'ready' : 'denied';
  })();
  const pending = run.finally(() => { permissionFlow = null; });
  permissionFlow = pending;
  return pending;
}

function reportDownloadAccessFailure(access: 'denied' | 'headers', purpose: string): void {
  if (access === 'headers') {
    const message = '下载权限已授予，但媒体访问规则尚未生效，请重试；若仍失败请重新加载扩展。';
    setBoot(message, true);
    toast(message, 5200);
    return;
  }
  const message = `需要允许“下载”和访问 B 站接口与动态媒体 CDN 才能${purpose}。请点击按钮并允许授权。`;
  setBoot(message, true);
  toast(`未授予下载权限，无法${purpose}`, 4800);
}

function reloadAfterPermissionGrant(): void {
  if (permissionReloadScheduled) return;
  permissionReloadScheduled = true;
  const value = input.value.trim();
  if (value && bvidFromInput(value)) {
    try {
      sessionStorage.setItem(RESUME_PARSE_KEY, value);
    } catch {}
  }
  toast('权限已授予，正在刷新下载页…', 2400);
  window.setTimeout(() => location.reload(), 80);
}

function refreshDownloadPermissions(): void {
  void syncDownloadPermissions();
}

chrome.permissions.onAdded?.addListener(refreshDownloadPermissions);
chrome.permissions.onRemoved?.addListener(refreshDownloadPermissions);
window.addEventListener('focus', refreshDownloadPermissions);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshDownloadPermissions();
});

async function directoryPermission(handle: FileSystemDirectoryHandle, request = false): Promise<boolean> {
  const directory = handle as PermissionDirectoryHandle;
  try {
    if (await directory.queryPermission({ mode: 'readwrite' }) === 'granted') return true;
    return request && await directory.requestPermission({ mode: 'readwrite' }) === 'granted';
  } catch {
    return false;
  }
}

async function refreshDestination(): Promise<void> {
  const supported = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  if (destinationDirectory) {
    const granted = await directoryPermission(destinationDirectory);
    destinationName.textContent = destinationDirectory.name;
    destinationNote.textContent = granted ? '队列中的成品会直接保存到这个文件夹' : '文件夹授权已失效，点击右侧按钮重新授权';
    pickDestination.textContent = granted ? '更换文件夹' : '重新授权';
    resetDestination.hidden = false;
  } else {
    destinationName.textContent = '浏览器默认下载目录';
    destinationNote.textContent = supported ? '未选择时保存到浏览器默认下载位置' : '当前浏览器不支持自选文件夹，将使用浏览器默认下载位置';
    pickDestination.textContent = '选择文件夹';
    pickDestination.disabled = !supported;
    resetDestination.hidden = true;
  }
}

async function authorizeDestination(): Promise<boolean> {
  if (!destinationDirectory) return true;
  let granted = false;
  try {
    granted = await (destinationDirectory as PermissionDirectoryHandle).requestPermission({ mode: 'readwrite' }) === 'granted';
  } catch {
    granted = await directoryPermission(destinationDirectory);
  }
  if (!granted) toast('下载文件夹尚未授权，请点击“重新授权”或恢复默认目录', 5200);
  await refreshDestination();
  return granted;
}

function toast(message: string, duration = 3600): void {
  window.clearTimeout(toastTimer);
  toastNode.textContent = message;
  toastNode.hidden = false;
  toastTimer = window.setTimeout(() => { toastNode.hidden = true; }, duration);
}

function hideRouteNotice(): void {
  window.clearTimeout(routeNoticeTimer);
  routeNoticeTimer = 0;
  routeNotice.hidden = true;
}

function showRouteNotice(titleText: string, message: string): void {
  window.clearTimeout(routeNoticeTimer);
  routeNoticeTitle.textContent = titleText;
  routeNoticeText.textContent = message;
  routeNotice.hidden = false;
  routeNoticeTimer = window.setTimeout(hideRouteNotice, 6500);
}

function setBoot(message: string, error = false): void {
  bootStatus.textContent = message;
  bootStatus.classList.toggle('error', error);
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function statusText(status: DownloadStatus): string {
  return ({
    queued: '等待中', downloading: '下载中', paused: '已暂停', muxing: '无损合流中',
    saving: '正在保存', completed: '已完成', error: '需要重试',
  } satisfies Record<DownloadStatus, string>)[status];
}

function statusClass(status: DownloadStatus): string {
  if (status === 'completed') return 'status done';
  if (status === 'paused' || status === 'queued') return 'status paused';
  if (status === 'error') return 'status error';
  return 'status';
}

function selectedQuality(): QualityOption | null {
  return currentFormats?.qualities.find((quality) => quality.id === Number(qualitySelect.value)) ?? null;
}

interface PartRange {
  start: number;
  end: number;
  parts: VideoInfo['pages'];
}

function selectedPartRange(): PartRange | null {
  if (!currentInfo) return null;
  if (currentInfo.pages.length < 2) {
    const part = currentInfo.pages.find((item) => item.cid === currentCid) ?? currentInfo.pages[0];
    return part ? { start: part.page, end: part.page, parts: [part] } : null;
  }
  const start = Number(rangeStartInput.value);
  const end = Number(rangeEndInput.value);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1
    || start > currentInfo.pages.length || end > currentInfo.pages.length || start > end) return null;
  const parts = currentInfo.pages
    .filter((part) => part.page >= start && part.page <= end)
    .sort((a, b) => a.page - b.page);
  return parts.length ? { start, end, parts } : null;
}

function updateStartAvailability(): void {
  const playable = !!currentFormats && (currentFormats.qualities.length > 0 || currentFormats.progressive.length > 0);
  startButton.disabled = submitting || !playable || !selectedPartRange();
}

function syncPartLocation(info: VideoInfo, cid: number): void {
  const part = info.pages.find((item) => item.cid === cid) ?? info.pages[0];
  const page = part?.page ?? 1;
  input.value = `https://www.bilibili.com/video/${info.bvid}${page > 1 ? `?p=${page}` : ''}`;
  window.history.replaceState(null, '', `?bvid=${info.bvid}${page > 1 ? `&p=${page}` : ''}`);
}

function isBilibiliVideoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && (url.hostname === 'www.bilibili.com' || url.hostname === 'bilibili.com')
      && /^\/video\/BV[0-9A-Za-z]{10}\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

async function openVideoTabUrl(): Promise<string | null> {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        const reply = await chrome.tabs.sendMessage(tab.id, { margin: 'current-download-target' }) as { url?: unknown } | undefined;
        if (typeof reply?.url === 'string' && isBilibiliVideoUrl(reply.url)) return reply.url;
      } catch {
        // 非 B 站视频标签页没有下载桥接脚本。
      }
    }
    return null;
  } catch {
    return null;
  }
}

function updateQueueHint(): void {
  startHint.classList.remove('error');
  if (!currentFormats) {
    startHint.textContent = '';
    return;
  }
  if (!currentFormats.qualities.length && !currentFormats.progressive.length) {
    startHint.textContent = '播放接口没有返回可下载媒体';
    return;
  }
  const range = selectedPartRange();
  if (!range) {
    startHint.textContent = '请填写有效的起始 P 和终止 P';
    startHint.classList.add('error');
    return;
  }
  if (currentInfo && currentInfo.pages.length > 1) {
    startHint.textContent = range.parts.length > 1
      ? `将加入 P${range.start}–P${range.end}，共 ${range.parts.length} 个分 P`
      : `仅加入 P${range.start} 到下载队列`;
    return;
  }
  startHint.textContent = '加入后可继续解析其他视频，队列会按顺序下载';
}

function updateEstimate(): void {
  if (!currentInfo || !currentFormats) return;
  const range = selectedPartRange();
  if (!range) {
    estimate.textContent = '请填写有效的下载范围';
    return;
  }
  const quality = selectedQuality();
  const audio = defaultAudio(currentFormats.audios);
  const mode = modeSelect.value;
  const count = range.parts.length;
  const bytes = (mode !== 'audio' ? quality?.stream.size ?? 0 : 0) + (mode !== 'video' ? audio?.size ?? 0 : 0);
  const parts = bytes ? `预计约 ${formatBytes(bytes * count)}` : '文件大小将在下载开始后计算';
  const action = mode === 'merged' ? '无损封装为 MP4' : mode === 'audio' ? '音轨原样保存为 M4A' : mode === 'video' ? '只保存视频轨' : '直接保存渐进 MP4';
  estimate.textContent = `${count > 1 ? `${count} 个任务共 ` : ''}${parts} · ${action} · 不进行重新编码`;
}

function updateRangeState(): void {
  const total = currentInfo?.pages.length ?? 0;
  const multi = total > 1;
  partRangeRow.hidden = !multi;
  rangeStartInput.max = String(Math.max(1, total));
  rangeEndInput.max = String(Math.max(1, total));
  const range = selectedPartRange();
  const invalid = multi && !range;
  if (invalid) {
    rangeStartInput.setAttribute('aria-invalid', 'true');
    rangeEndInput.setAttribute('aria-invalid', 'true');
    rangeSummary.textContent = `请输入 1–${total}，且起始 P 不大于终止 P`;
  } else {
    rangeStartInput.removeAttribute('aria-invalid');
    rangeEndInput.removeAttribute('aria-invalid');
    if (multi && range) {
      rangeSummary.textContent = range.start === 1 && range.end === total && range.parts.length === total
        ? `整个合集：P1–P${total}，共 ${total} 项`
        : range.start === range.end
          ? `仅下载 P${range.start}`
          : `下载 P${range.start}–P${range.end}，共 ${range.parts.length} 项`;
    }
  }
  updateEstimate();
  updateQueueHint();
  updateStartAvailability();
}

function normalizeRangeInputs(): void {
  if (!currentInfo || currentInfo.pages.length < 2) return;
  const total = currentInfo.pages.length;
  const startRaw = rangeStartInput.value.trim();
  const endRaw = rangeEndInput.value.trim();
  const start = Number(startRaw);
  const end = Number(endRaw);
  rangeStartInput.value = String(!startRaw || !Number.isInteger(start) ? 1 : Math.max(1, Math.min(total, start)));
  rangeEndInput.value = String(!endRaw || !Number.isInteger(end) ? total : Math.max(1, Math.min(total, end)));
  updateRangeState();
}

async function hasStorageCapacity(taskCount: number): Promise<boolean> {
  if (!currentFormats) return true;
  const mode = modeSelect.value as DownloadMode;
  const quality = selectedQuality();
  const audio = defaultAudio(currentFormats.audios);
  const media = mode === 'direct' ? currentFormats.progressive[0]?.size ?? 0 : quality?.stream.size ?? 0;
  const perTask = (mode !== 'audio' ? media : 0) + (mode !== 'video' && mode !== 'direct' ? audio?.size ?? 0 : 0);
  const needed = perTask * taskCount * 2;
  if (!needed || !navigator.storage?.estimate) return true;
  try {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    const available = Math.max(0, quota - usage);
    if (quota > 0 && available < needed) {
      const message = `本地临时存储空间不足：至少需要约 ${formatBytes(needed)}，当前可用约 ${formatBytes(available)}。请清理磁盘或移除未完成任务后重试。`;
      toast(message, 5600);
      setBoot(message, true);
      return false;
    }
  } catch {
    // 无法查询配额时交给写入阶段处理 QuotaExceededError。
  }
  return true;
}

function renderModes(): void {
  if (!currentFormats) return;
  const previous = modeSelect.value;
  modeSelect.replaceChildren();
  const options: { value: DownloadMode; label: string }[] = [];
  if (currentFormats.qualities.length) {
    if (currentFormats.audios.length) options.push({ value: 'merged', label: '完整视频（画面 + 声音）' });
    options.push({ value: 'video', label: '仅视频画面（无声）' });
    if (currentFormats.audios.length) options.push({ value: 'audio', label: '仅音频（M4A）' });
  } else if (currentFormats.progressive.length === 1 && currentFormats.progressive[0].mimeType === 'video/mp4') {
    options.push({ value: 'direct', label: '完整视频（MP4）' });
  }
  for (const item of options) {
    const option = make('option', '', item.label);
    option.value = item.value;
    modeSelect.append(option);
  }
  if (options.some((item) => item.value === previous)) modeSelect.value = previous;
}

function renderFormats(formats: MediaFormats): void {
  currentFormats = formats;
  qualitySelect.replaceChildren();
  for (const quality of formats.qualities) {
    const option = make('option', '', `${quality.label} · ${quality.codecLabel}${quality.frameRate ? ` · ${Math.round(quality.frameRate)}fps` : ''}${quality.stream.size ? ` · 约 ${formatBytes(quality.stream.size)}` : ''}`);
    option.value = String(quality.id);
    qualitySelect.append(option);
  }
  if (!formats.qualities.length) {
    const option = make('option', '', formats.progressive.length ? '渐进 MP4（浏览器可用画质）' : '没有可用清晰度');
    option.value = '0';
    qualitySelect.append(option);
  } else {
    qualitySelect.value = String(defaultQualityId(formats.qualities));
  }
  qualitySelect.disabled = !formats.qualities.length;
  renderModes();
  updateRangeState();
}

function renderSource(info: VideoInfo, formats: MediaFormats): void {
  currentInfo = info;
  source.hidden = false;
  cover.src = info.cover;
  cover.alt = `${info.title} 封面`;
  cover.referrerPolicy = 'no-referrer';
  title.textContent = info.title;
  meta.textContent = `${info.owner || '未知作者'} · ${info.bvid} · ${formatDuration(info.duration)} · ${info.pages.length} 个分 P`;
  partSelect.replaceChildren();
  for (const part of info.pages) {
    const option = make('option', '', `P${part.page} · ${part.title}${part.duration ? ` · ${formatDuration(part.duration)}` : ''}`);
    option.value = String(part.cid);
    partSelect.append(option);
  }
  partSelect.value = String(currentCid || info.cid);
  partSelect.disabled = info.pages.length < 2;
  const total = Math.max(1, info.pages.length);
  rangeStartInput.max = String(total);
  rangeEndInput.max = String(total);
  rangeStartInput.value = '1';
  rangeEndInput.value = String(total);
  rangeStartInput.removeAttribute('aria-invalid');
  rangeEndInput.removeAttribute('aria-invalid');
  renderFormats(formats);
}

async function loadForPart(cid: number): Promise<void> {
  if (!currentInfo) return;
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  startButton.disabled = true;
  setBoot('正在读取这个分 P 的可用清晰度…');
  try {
    const formats = await getPlayFormats(currentInfo.bvid, cid, controller.signal);
    if (controller.signal.aborted) return;
    currentCid = cid;
    partSelect.value = String(cid);
    renderFormats(formats);
    syncPartLocation(currentInfo, cid);
    setBoot('解析完成，选择分 P 与保存内容后即可加入队列。');
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : '读取清晰度失败';
    setBoot(message, true);
    toast(message);
  }
}

async function loadVideoFixed(value: string, pageNumber?: number): Promise<void> {
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  lookup.disabled = true;
  startButton.disabled = true;
  setBoot('正在读取视频信息与可用画质…');
  try {
    const requestedPage = pageNumber ?? pageFromInput(value);
    const view = await getVideoInfo(value, controller.signal);
    if (controller.signal.aborted) return;
    const selectedCid = view.pages.find((part) => part.page === requestedPage)?.cid ?? view.cid;
    const formats = await getPlayFormats(view.bvid, selectedCid, controller.signal);
    if (controller.signal.aborted) return;
    currentCid = selectedCid;
    renderSource(view, formats);
    syncPartLocation(view, selectedCid);
    setBoot('解析完成，选择画质和分 P 后即可加入队列。');
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = error instanceof Error ? error.message : '解析视频失败';
    setBoot(message, true);
    if (source.hidden) toast(message);
  } finally {
    lookup.disabled = false;
  }
}

function parseRoutedTarget(raw: unknown): { bvid: string; part: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { bvid?: unknown; part?: unknown };
  if (typeof value.bvid !== 'string' || !/^BV[0-9A-Za-z]{10}$/.test(value.bvid)) return null;
  const part = value.part === undefined ? 1 : value.part;
  if (typeof part !== 'number' || !Number.isInteger(part) || part < 1 || part > 10000) return null;
  return { bvid: value.bvid, part };
}

async function applyRoutedTarget(target: { bvid: string; part: number }): Promise<void> {
  routeSequence++;
  try {
    sessionStorage.removeItem(RESUME_PARSE_KEY);
  } catch {}
  const url = `https://www.bilibili.com/video/${target.bvid}${target.part > 1 ? `?p=${target.part}` : ''}`;
  input.value = url;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const label = `${target.bvid}${target.part > 1 ? ` · P${target.part}` : ''}`;
  showRouteNotice('已填入当前下载页', `已将 ${label} 填入当前页面，正在准备读取视频信息；不会自动加入下载队列。`);
  if (!downloadPermissionReady) await syncDownloadPermissions();
  if (!downloadPermissionReady) {
    setBoot('已填入视频链接。首次使用下载中心请点击“解析”并授权。');
    showRouteNotice('已填入当前下载页', `已将 ${label} 填入当前页面；点击“解析”并授权后即可继续，不会自动加入下载队列。`);
    return;
  }
  await loadVideoFixed(url, target.part);
}

function installDownloadRouteListener(): void {
  if (routeListenerInstalled || !chrome.runtime.onMessage?.addListener) return;
  routeListenerInstalled = true;
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!ownsDownloadCenter || message?.margin !== 'route-download-target') return;
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false });
      return;
    }
    const hasTarget = message.target !== undefined;
    const target = hasTarget ? parseRoutedTarget(message.target) : null;
    if (hasTarget && !target) {
      sendResponse({ ok: false });
      return;
    }
    void downloadTabIdentity.then((identity) => {
      sendResponse({ ok: true, ...identity });
      if (target) void applyRoutedTarget(target);
      else window.focus();
    });
    return true;
  });
}

function ensureOutputName(task: DownloadTask): string {
  return outputFilename({
    title: task.title,
    page: task.page,
    partTitle: task.partTitle,
    multipleParts: task.multipleParts,
    extension: task.mode === 'audio' ? 'm4a' : 'mp4',
  });
}

function newTasks(): DownloadTask[] {
  if (!currentInfo || !currentFormats || !currentCid) return [];
  const mode = modeSelect.value as DownloadMode;
  const quality = selectedQuality();
  const audio = defaultAudio(currentFormats.audios);
  const now = Date.now();
  const range = selectedPartRange();
  if (!range) return [];
  const parts = range.parts;
  return parts.map((part, index): DownloadTask => {
    const task: DownloadTask = {
      id: crypto.randomUUID(),
      bvid: currentInfo!.bvid,
      aid: currentInfo!.aid,
      cid: part.cid,
      page: part.page,
      partTitle: part.title,
      title: currentInfo!.title,
      owner: currentInfo!.owner,
      multipleParts: currentInfo!.pages.length > 1,
      duration: part.duration || currentInfo!.duration,
      qualityId: quality?.id ?? 0,
      videoCodecs: quality?.codecs ?? '',
      audioCodecs: audio?.codecs ?? '',
      mode,
      status: 'queued',
      phase: '等待开始',
      progress: 0,
      downloaded: 0,
      total: 0,
      outputName: '',
      error: '',
      createdAt: now + index,
      updatedAt: now + index,
    };
    task.outputName = ensureOutputName(task);
    return task;
  });
}

function paintActive(task: DownloadTask): void {
  active.hidden = false;
  activeTitle.textContent = `${task.multipleParts ? `P${task.page} · ` : ''}${task.title}`;
  activeStatus.textContent = statusText(task.status);
  activeStatus.className = statusClass(task.status);
  const percent = Math.max(0, Math.min(100, task.progress));
  bar.style.width = `${percent}%`;
  bar.parentElement?.setAttribute('aria-valuenow', String(Math.round(percent)));
  phase.textContent = task.phase || (task.error ? task.error : statusText(task.status));
  amount.textContent = task.total > 0
    ? `${formatBytes(task.downloaded)} / ${formatBytes(task.total)} · ${percent.toFixed(1)}%`
    : task.progress > 0 ? `${percent.toFixed(1)}%` : '';
  const running = task.status === 'downloading' || task.status === 'muxing' || task.status === 'saving';
  pauseButton.hidden = !running;
  cancelButton.hidden = !running;
  refreshBatchControls();
}

function waitForDownload(id: number, signal: AbortSignal): Promise<void> {
  const inspect = (item: chrome.downloads.DownloadItem): boolean => {
    if (item.state === 'complete') return true;
    if (item.state === 'interrupted') throw new Error(`浏览器保存失败：${item.error || '下载被中断'}`);
    return false;
  };
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      chrome.downloads.onChanged.removeListener(listener);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => {
      void chrome.downloads.cancel(id).catch(() => {});
      finish(new DOMException('任务已暂停', 'AbortError'));
    };
    const listener = (delta: chrome.downloads.DownloadDelta) => {
      if (delta.id !== id || !delta.state) return;
      chrome.downloads.search({ id }).then(([item]) => {
        if (!item) return;
        try {
          if (inspect(item)) finish();
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      }).catch((error) => finish(error instanceof Error ? error : new Error(String(error))));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    chrome.downloads.onChanged.addListener(listener);
    signal.addEventListener('abort', abort, { once: true });
    chrome.downloads.search({ id }).then(([item]) => {
      if (!item) return;
      try {
        if (inspect(item)) finish();
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    }).catch((error) => finish(error instanceof Error ? error : new Error(String(error))));
  });
}

function numberedFilename(filename: string, index: number): string {
  if (!index) return filename;
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? `${filename.slice(0, dot)} (${index})${filename.slice(dot)}` : `${filename} (${index})`;
}

async function availableFileHandle(directory: FileSystemDirectoryHandle, filename: string): Promise<{ handle: FileSystemFileHandle; name: string }> {
  for (let index = 0; index < 10000; index++) {
    const name = numberedFilename(filename, index);
    try {
      const handle = await directory.getFileHandle(name);
      if (handle) continue;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') {
        return { handle: await directory.getFileHandle(name, { create: true }), name };
      }
      throw error;
    }
  }
  throw new Error('目标文件夹中存在过多同名文件');
}

async function writeArtifactToDirectory(
  directory: FileSystemDirectoryHandle,
  artifact: { file: Blob; filename: string },
  signal: AbortSignal,
): Promise<string> {
  const target = await availableFileHandle(directory, artifact.filename);
  const reader = artifact.file.stream().getReader();
  const writer = await target.handle.createWritable();
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      await writer.write(value as Uint8Array<ArrayBuffer>);
    }
    await writer.close();
    return target.name;
  } catch (error) {
    await reader.cancel().catch(() => {});
    await writer.abort(error).catch(() => {});
    await directory.removeEntry(target.name).catch(() => {});
    throw error;
  }
}

async function saveArtifact(task: DownloadTask, artifact: { file: Blob; filename: string }, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException('任务已暂停', 'AbortError');
  const directory = destinationDirectory;
  if (directory && !await directoryPermission(directory)) {
    throw new Error('所选下载文件夹的授权已失效，请点击“重新授权”或恢复默认目录后重试');
  }
  task.status = 'saving';
  task.phase = directory ? `正在保存到文件夹「${directory.name}」` : '正在交给浏览器保存到默认下载目录';
  task.progress = 98;
  task.outputName = artifact.filename;
  task.updatedAt = Date.now();
  paintActive(task);
  await saveTask(task);
  if (directory) {
    task.outputName = await writeArtifactToDirectory(directory, artifact, signal);
    return;
  }
  const url = URL.createObjectURL(artifact.file);
  try {
    const id = await chrome.downloads.download({
      url,
      filename: `MARGIN 下载/${artifact.filename}`,
      conflictAction: 'uniquify',
      saveAs: false,
    });
    if (id == null) throw new Error('浏览器没有创建下载文件');
    await waitForDownload(id, signal);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

async function runTask(task: DownloadTask): Promise<DownloadStatus | 'canceled'> {
  if (activeTask) {
    return task.status;
  }
  activeTask = task;
  activeController = new AbortController();
  cancelRequested = false;
  task.status = 'downloading';
  task.error = '';
  task.phase = '准备下载';
  task.updatedAt = Date.now();
  await saveTask(task);
  paintActive(task);
  await renderHistory();

  let lastSaved = 0;
  const progress = (update: DownloadProgress) => {
    task.status = update.status;
    task.phase = update.phase;
    task.progress = update.progress;
    task.downloaded = update.downloaded;
    task.total = update.total;
    task.updatedAt = Date.now();
    paintActive(task);
    if (Date.now() - lastSaved > 300) {
      lastSaved = Date.now();
      void saveTask(task).catch(() => {});
    }
  };

  try {
    if (!await ensureMediaRequestHeaders()) throw new Error('媒体访问规则尚未生效，请重试');
    const artifact = await buildDownload(task, activeController.signal, progress);
    await saveArtifact(task, artifact, activeController.signal);
    task.status = 'completed';
    task.phase = '已保存到下载位置';
    task.progress = 100;
    task.updatedAt = Date.now();
    await saveTask(task);
    paintActive(task);
    await clearTaskDirectory(task.id).catch(() => {});
    toast('下载完成，文件已保存');
    return 'completed';
  } catch (error) {
    if (cancelRequested) {
      await clearTaskDirectory(task.id).catch(() => {});
      await removeTask(task.id).catch(() => {});
      active.hidden = true;
      return 'canceled';
    }
    if (error instanceof MediaPermissionError) {
      task.status = 'paused';
      task.error = '';
      task.requiredOrigins = error.origins;
      task.phase = '需要授权访问新的媒体节点后继续下载';
      task.updatedAt = Date.now();
      paintActive(task);
      await saveTask(task).catch(() => {});
      toast('下载地址使用了尚未授权的媒体节点，点击“继续下载”完成授权', 5200);
      return 'paused';
    }
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    task.status = aborted ? 'paused' : 'error';
    task.error = aborted ? '' : downloadErrorMessage(error);
    task.phase = aborted ? '已暂停，临时文件已保留，可继续下载' : `下载中断：${task.error}`;
    task.updatedAt = Date.now();
    paintActive(task);
    await saveTask(task).catch(() => {});
    if (!aborted) toast(`下载中断：${task.error}`, 5200);
    return task.status;
  } finally {
    activeTask = null;
    activeController = null;
    cancelRequested = false;
    await renderHistory();
  }
}

function formatWhen(timestamp: number): string {
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

async function pumpQueue(): Promise<void> {
  if (pumping || activeTask) return;
  pumping = true;
  try {
    while (!activeTask) {
      const next = pendingHead(await listTasks());
      if (!next || next.status !== 'queued') break;
      const result = await runTask(next);
      if (result === 'paused') break;
    }
  } finally {
    pumping = false;
    await renderHistory();
  }
}

function pendingHead(tasks: DownloadTask[]): DownloadTask | undefined {
  return pendingTasksInOrder(tasks)[0];
}

async function enqueueTasks(tasks: DownloadTask[]): Promise<{ added: number; revived: number } | null> {
  if (!tasks.length) return null;
  const existing = await listTasks();
  const plan = planEnqueue(existing, tasks);
  if (!plan.writes.length) {
    toast('相同分 P、画质和保存内容的未完成任务已在队列中');
    return null;
  }
  if (existing.filter((task) => task.status === 'queued').length + plan.queued > 300) {
    toast('下载队列最多保留 300 个等待任务，请先等待或移除一部分');
    return null;
  }
  let nextOrder = nextQueueOrder(existing);
  for (const task of plan.writes) {
    if (task.queueOrder === undefined) task.queueOrder = nextOrder++;
  }
  historyView = 'queue';
  await saveTasks(plan.writes);
  await renderHistory();
  const messages: string[] = [];
  if (plan.added) messages.push(plan.added > 1 ? `已加入下载队列：${plan.added} 个分 P` : '已加入下载队列');
  if (plan.revived) messages.push(plan.revived > 1 ? `已重新加入 ${plan.revived} 个失败任务` : '失败任务已重新加入队列');
  const suffix = plan.skipped ? `（已跳过 ${plan.skipped} 项重复任务）` : '';
  toast(messages.join('，') + suffix);
  void pumpQueue();
  return { added: plan.added, revived: plan.revived };
}

async function queueExisting(task: DownloadTask): Promise<void> {
  if (activeTask) {
    toast('当前任务结束后会自动继续队列');
    return;
  }
  const access = await ensureDownloadPermissions();
  if (access === 'granted') {
    reloadAfterPermissionGrant();
    return;
  }
  if (access === 'denied') {
    reportDownloadAccessFailure('denied', '继续下载');
    return;
  }
  if (!await ensureMediaRequestHeaders()) {
    reportDownloadAccessFailure('headers', '继续下载');
    return;
  }
  task.requiredOrigins = undefined;
  if (task.queueOrder === undefined) task.queueOrder = nextQueueOrder(await listTasks());
  task.status = 'queued';
  task.error = '';
  task.phase = '等待继续下载';
  task.updatedAt = Date.now();
  await saveTask(task);
  await renderHistory();
  void pumpQueue();
}

function refreshBatchControls(): void {
  const total = selectableTaskIds.length;
  const selected = selectableTaskIds.filter((id) => selectedTaskIds.has(id)).length;
  const queueVisible = historyView === 'queue';
  queueBatchBar.hidden = !queueVisible || total === 0;
  activeSelectWrap.hidden = !queueVisible || !activeTask;
  queueSelectAll.disabled = total === 0;
  queueSelectAll.checked = total > 0 && selected === total;
  queueSelectAll.indeterminate = selected > 0 && selected < total;
  queueSelectionSummary.textContent = total ? `已选 ${selected} / ${total} 项` : '';
  cancelSelected.disabled = selected === 0 || batchCancelBusy;
  cancelSelected.textContent = selected ? `取消所选（${selected}）` : '取消所选';
  activeSelect.checked = !!activeTask && selectedTaskIds.has(activeTask.id);
}

function syncVisibleSelection(): void {
  historyList.querySelectorAll<HTMLInputElement>('.task-select').forEach((checkbox) => {
    const row = checkbox.closest<HTMLElement>('.task-row');
    checkbox.checked = !!row?.dataset.taskId && selectedTaskIds.has(row.dataset.taskId);
  });
  refreshBatchControls();
}

function confirmBatchCancel(count: number, includesActive: boolean): Promise<boolean> {
  batchCancelCopy.textContent = includesActive
    ? `将取消所选的 ${count} 个未完成任务：当前任务会立即停止，其他任务会从队列移除并清理临时文件；已完成记录不会受影响。`
    : `将取消所选的 ${count} 个未完成任务：所选任务会从队列移除并清理临时文件；已完成记录不会受影响。`;
  return new Promise((resolve) => {
    batchCancelResolve = resolve;
    batchCancelDialog.showModal();
  });
}

function settleBatchCancel(confirmed: boolean): void {
  const resolve = batchCancelResolve;
  batchCancelResolve = null;
  if (batchCancelDialog.open) batchCancelDialog.close();
  resolve?.(confirmed);
}

async function cancelSelectedTasks(): Promise<void> {
  if (batchCancelBusy || !selectedTaskIds.size) return;
  batchCancelBusy = true;
  refreshBatchControls();
  try {
    const selected = (await listTasks()).filter((task) => selectedTaskIds.has(task.id) && task.status !== 'completed');
    if (!selected.length) {
      selectedTaskIds.clear();
      await renderHistory();
      return;
    }
    const initialActiveId = activeTask?.id;
    if (!await confirmBatchCancel(selected.length, !!initialActiveId && selected.some((task) => task.id === initialActiveId))) return;
    const current = (await listTasks()).filter((task) => selectedTaskIds.has(task.id) && task.status !== 'completed');
    if (!current.length) {
      toast('所选任务已完成，无需取消');
      selectedTaskIds.clear();
      await renderHistory();
      return;
    }
    const activeId = activeTask?.id;
    const cancelingActive = !!activeId && current.some((task) => task.id === activeId);
    if (cancelingActive) {
      cancelRequested = true;
      activeController?.abort();
    }
    const removable = current.filter((task) => task.id !== activeId).map((task) => task.id);
    await Promise.all(removable.map((id) => clearTaskDirectory(id).catch(() => {})));
    await removeTasks(removable);
    selectedTaskIds.clear();
    await renderHistory();
    toast(cancelingActive ? '已取消所选任务，当前任务正在停止' : `已取消 ${current.length} 个任务`);
    void pumpQueue();
  } catch {
    toast('批量取消失败，请重试');
  } finally {
    batchCancelBusy = false;
    refreshBatchControls();
  }
}

function clearQueueDrop(): void {
  if (dropRow) dropRow.classList.remove('drop-before', 'drop-after');
  dropRow = null;
}

function clearQueueDrag(): void {
  clearQueueDrop();
  dragTaskId = '';
  historyList.querySelectorAll('.task-row.dragging').forEach((row) => row.classList.remove('dragging'));
}

async function moveQueuedTask(draggedId: string, targetId: string, after: boolean, focusAfter = false): Promise<boolean> {
  if (reorderBusy) return false;
  reorderBusy = true;
  try {
    const updates = planQueueReorder(await listTasks(), draggedId, targetId, after);
    if (!updates) return false;
    await saveQueueOrders(updates);
    await renderHistory();
    if (focusAfter) {
      historyList.querySelector<HTMLButtonElement>(`[data-task-id="${CSS.escape(draggedId)}"] .drag-handle`)?.focus();
    }
    return true;
  } catch {
    toast('调整下载顺序失败，请重试');
    return false;
  } finally {
    reorderBusy = false;
  }
}

function createTaskRow(task: DownloadTask, queuedPosition?: number): HTMLElement {
  const row = make('article', 'task-row');
  row.dataset.taskId = task.id;
  const selectable = task.status !== 'completed';
  const leading = selectable ? make('div', 'task-leading') : null;
  if (leading) {
    row.classList.add('has-select');
    const select = make('input', 'task-select') as HTMLInputElement;
    select.type = 'checkbox';
    select.checked = selectedTaskIds.has(task.id);
    select.setAttribute('aria-label', `选择「${task.title}」`);
    select.addEventListener('change', () => {
      if (select.checked) selectedTaskIds.add(task.id);
      else selectedTaskIds.delete(task.id);
      refreshBatchControls();
    });
    leading.append(select);
  }
  const copy = make('div');
  const part = task.multipleParts ? `P${task.page} · ` : '';
  const queuePosition = queuedPosition ? `队列 #${queuedPosition} · ` : '';
  const mode = task.mode === 'audio' ? '仅音频' : task.mode === 'video' ? '仅视频画面（无声）' : task.mode === 'merged' ? '完整视频（画面 + 声音）' : '渐进 MP4';
  copy.append(
    make('h3', '', `${part}${task.title}`),
    make('p', '', `${queuePosition}${statusText(task.status)} · ${mode} · ${formatWhen(task.updatedAt)}`),
  );
  if (task.error) copy.append(make('p', '', task.error));
  const actions = make('div', 'task-row-actions');
  if ((task.status === 'paused' || task.status === 'error') && !activeTask) {
    const retry = make('button', 'button primary', task.status === 'paused' ? '继续下载' : '重试');
    retry.type = 'button';
    retry.addEventListener('click', () => { void queueExisting(task); });
    actions.append(retry);
  }
  const label = task.status === 'queued' ? '移出队列' : task.status === 'completed' ? '移除记录' : task.status === 'paused' || task.status === 'error' ? '移除' : '取消';
  const remove = make('button', 'button quiet', label);
  remove.type = 'button';
  remove.addEventListener('click', async () => {
    await clearTaskDirectory(task.id).catch(() => {});
    await removeTask(task.id);
    await renderHistory();
    void pumpQueue();
  });
  actions.append(remove);

  if (task.status !== 'queued') {
    if (leading) row.append(leading, copy, actions);
    else row.append(copy, actions);
    return row;
  }

  row.classList.add('has-drag');
  const handle = make('button', 'drag-handle', '⋮⋮');
  handle.type = 'button';
  handle.draggable = true;
  handle.title = '拖动调整下载顺序';
  handle.setAttribute('aria-label', `调整「${task.title}」的下载顺序，可拖动或按上下方向键`);
  handle.addEventListener('dragstart', (event) => {
    dragTaskId = task.id;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', task.id);
    }
    window.setTimeout(() => {
      if (dragTaskId === task.id) row.classList.add('dragging');
    }, 0);
  });
  handle.addEventListener('dragend', clearQueueDrag);
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const movingDown = event.key === 'ArrowDown';
    void (async () => {
      try {
        const queued = pendingTasksInOrder(await listTasks()).filter((item) => item.status === 'queued');
        const index = queued.findIndex((item) => item.id === task.id);
        const neighbor = queued[index + (movingDown ? 1 : -1)];
        if (neighbor) await moveQueuedTask(task.id, neighbor.id, movingDown, true);
      } catch {
        toast('调整下载顺序失败，请重试');
      }
    })();
  });
  row.addEventListener('dragover', (event) => {
    if (!dragTaskId || dragTaskId === task.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = row.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    if (dropRow && dropRow !== row) clearQueueDrop();
    dropRow = row;
    row.classList.toggle('drop-before', !after);
    row.classList.toggle('drop-after', after);
  });
  row.addEventListener('dragleave', (event) => {
    const next = event.relatedTarget;
    if (dropRow === row && (!(next instanceof Node) || !row.contains(next))) clearQueueDrop();
  });
  row.addEventListener('drop', (event) => {
    event.preventDefault();
    const source = dragTaskId || event.dataTransfer?.getData('text/plain') || '';
    if (!source || source === task.id) {
      clearQueueDrag();
      return;
    }
    const rect = row.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    clearQueueDrag();
    void moveQueuedTask(source, task.id, after);
  });
  leading?.append(handle);
  if (leading) row.append(leading, copy, actions);
  else row.append(copy, actions);
  return row;
}

async function renderHistory(): Promise<void> {
  const all = await listTasks();
  const activeId = activeTask?.id;
  const queuePool = all.filter((task) => task.status !== 'completed' && task.id !== activeId);
  const completed = all.filter((task) => task.status === 'completed').sort((a, b) => b.updatedAt - a.updatedAt);
  const selectable = [...queuePool.map((task) => task.id), ...(activeTask ? [activeTask.id] : [])];
  const selectableSet = new Set(selectable);
  for (const id of [...selectedTaskIds]) {
    if (!selectableSet.has(id)) selectedTaskIds.delete(id);
  }
  selectableTaskIds = selectable;
  queueCount.textContent = String(queuePool.length);
  doneCount.textContent = String(completed.length);
  const showQueue = historyView === 'queue';
  queueTab.setAttribute('aria-selected', String(showQueue));
  doneTab.setAttribute('aria-selected', String(!showQueue));
  queueTab.tabIndex = showQueue ? 0 : -1;
  doneTab.tabIndex = showQueue ? -1 : 0;
  historyTitle.textContent = showQueue ? '下载队列' : '已完成';
  historyList.setAttribute('aria-labelledby', showQueue ? 'history-queue-tab' : 'history-done-tab');
  clearDone.hidden = showQueue;
  clearDone.disabled = completed.length === 0;
  clearQueueDrop();
  refreshBatchControls();
  historyList.replaceChildren();

  if (!showQueue) {
    queueSummary.hidden = true;
    const tasks = completed.slice(0, doneLimit);
    if (!tasks.length) {
      historyList.append(make('div', 'history-empty', '还没有已完成记录。'));
      return;
    }
    for (const task of tasks) historyList.append(createTaskRow(task));
    if (completed.length > tasks.length) {
      const more = make('button', 'button quiet history-more', `显示更多（剩余 ${completed.length - tasks.length} 项）`);
      more.type = 'button';
      more.addEventListener('click', () => {
        doneLimit += 50;
        void renderHistory();
      });
      historyList.append(more);
    }
    return;
  }

  const queued = queuePool
    .filter((task) => task.status === 'queued')
    .sort((a, b) => queueRank(a) - queueRank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const queuedOrder = new Map(queued.map((task, index) => [task.id, index + 1]));
  const head = pendingHead(all);
  const blockedHeadId = head?.status === 'paused' ? head.id : undefined;
  const priority = (task: DownloadTask): number => task.id === blockedHeadId ? 0 : task.status === 'queued' ? 1 : 2;
  const ordered = [...queuePool].sort((a, b) => {
    const order = priority(a) - priority(b);
    if (order) return order;
    if (a.status === 'queued' && b.status === 'queued') {
      return queueRank(a) - queueRank(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    }
    return b.updatedAt - a.updatedAt;
  });
  queueSummary.hidden = queuePool.length === 0;
  const reorderHint = queued.length > 1 ? ' · 拖动左侧手柄调整顺序' : '';
  queueSummary.textContent = blockedHeadId
    ? `队列已暂停：等待「${head?.title ?? '已暂停任务'}」继续下载${queued.length ? `，其后还有 ${queued.length} 项` : ''}${reorderHint}`
    : queued.length
      ? `队列中等待 ${queued.length} 项${activeTask ? ' · 正在下载当前任务' : ''}${reorderHint}`
      : queuePool.length ? `有 ${queuePool.length} 项需要处理` : '';
  const tasks = ordered.slice(0, queueLimit);
  if (!tasks.length) {
    historyList.append(make('div', 'history-empty', '当前没有待下载任务。'));
    return;
  }
  for (const task of tasks) historyList.append(createTaskRow(task, queuedOrder.get(task.id)));
  if (ordered.length > tasks.length) {
    const more = make('button', 'button quiet history-more', `显示更多（剩余 ${ordered.length - tasks.length} 项）`);
    more.type = 'button';
    more.addEventListener('click', () => {
      queueLimit += 50;
      void renderHistory();
    });
    historyList.append(more);
  }
}

async function parseFromInput(): Promise<void> {
  const value = input.value.trim();
  if (!value) return;
  const access = await ensureDownloadPermissions();
  if (access === 'granted') {
    reloadAfterPermissionGrant();
    return;
  }
  if (access === 'denied') {
    reportDownloadAccessFailure('denied', '解析下载');
    return;
  }
  void pumpQueue();
  await loadVideoFixed(value);
}

lookup.addEventListener('click', () => { void parseFromInput(); });
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void parseFromInput();
});
routeNoticeClose.addEventListener('click', hideRouteNotice);
partSelect.addEventListener('change', () => { void loadForPart(Number(partSelect.value)); });
rangeStartInput.addEventListener('input', updateRangeState);
rangeEndInput.addEventListener('input', updateRangeState);
rangeStartInput.addEventListener('change', normalizeRangeInputs);
rangeEndInput.addEventListener('change', normalizeRangeInputs);
qualitySelect.addEventListener('change', updateEstimate);
modeSelect.addEventListener('change', updateEstimate);
startButton.addEventListener('click', () => {
  if (submitting) return;
  submitting = true;
  const tasks = newTasks();
  if (!tasks.length) {
    submitting = false;
    return;
  }
  startButton.disabled = true;
  void (async () => {
    try {
      const access = await ensureDownloadPermissions();
      if (access === 'granted') {
        reloadAfterPermissionGrant();
        return;
      }
      if (access === 'denied') {
        reportDownloadAccessFailure('denied', '加入下载队列');
        return;
      }
      if (!await ensureMediaRequestHeaders()) {
        reportDownloadAccessFailure('headers', '加入下载队列');
        return;
      }
      if (!await hasStorageCapacity(tasks.length)) return;
      if (!await authorizeDestination()) return;
      const result = await enqueueTasks(tasks);
      if (result) {
        setBoot(result.revived && !result.added
          ? '失败任务已重新加入队列，可以继续解析下一个视频。'
          : result.added > 1
            ? `已把 ${result.added} 个分 P 加入队列，可以继续解析下一个视频。`
            : '已加入队列，可以继续解析下一个视频或调整下载内容。');
      }
    } finally {
      submitting = false;
      updateStartAvailability();
    }
  })();
});
pauseButton.addEventListener('click', () => {
  activeController?.abort();
  pauseButton.disabled = true;
  window.setTimeout(() => { pauseButton.disabled = false; }, 500);
});
cancelButton.addEventListener('click', () => {
  cancelRequested = true;
  activeController?.abort();
});
queueSelectAll.addEventListener('change', () => {
  if (queueSelectAll.checked) {
    for (const id of selectableTaskIds) selectedTaskIds.add(id);
  } else {
    for (const id of selectableTaskIds) selectedTaskIds.delete(id);
  }
  syncVisibleSelection();
});
activeSelect.addEventListener('change', () => {
  if (!activeTask) return;
  if (activeSelect.checked) selectedTaskIds.add(activeTask.id);
  else selectedTaskIds.delete(activeTask.id);
  refreshBatchControls();
});
cancelSelected.addEventListener('click', () => { void cancelSelectedTasks(); });
batchCancelConfirm.addEventListener('click', () => { settleBatchCancel(true); });
batchCancelDismiss.addEventListener('click', () => { settleBatchCancel(false); });
batchCancelDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  settleBatchCancel(false);
});
batchCancelDialog.addEventListener('close', () => {
  if (batchCancelResolve) settleBatchCancel(false);
});
queueTab.addEventListener('click', () => {
  if (historyView === 'queue') return;
  historyView = 'queue';
  void renderHistory();
});
doneTab.addEventListener('click', () => {
  if (historyView === 'done') return;
  historyView = 'done';
  void renderHistory();
});
clearDone.addEventListener('click', async () => {
  const tasks = await listTasks();
  await Promise.all(tasks.filter((task) => task.status === 'completed').map(async (task) => {
    await clearTaskDirectory(task.id).catch(() => {});
    await removeTask(task.id);
  }));
  await renderHistory();
});
pickDestination.addEventListener('click', () => {
  const picker = (window as unknown as {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker) {
    toast('当前浏览器不支持自选下载文件夹，请使用浏览器默认下载目录');
    return;
  }
  void picker.call(window, { id: 'margin-downloads', mode: 'readwrite' }).then(async (handle) => {
    destinationDirectory = handle;
    try {
      await saveDownloadDirectory(handle);
    } catch {
      toast('已选择文件夹，但浏览器无法记住它；下次打开需重新选择', 4800);
    }
    await refreshDestination();
    toast(`下载位置已改为文件夹「${handle.name}」`);
  }).catch((error) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) toast('选择下载文件夹失败，请重试');
  });
});
resetDestination.addEventListener('click', () => {
  destinationDirectory = null;
  void clearDownloadDirectory().catch(() => {});
  void refreshDestination().then(() => toast('已恢复浏览器默认下载目录'));
});

async function boot(): Promise<void> {
  if (!await acquireSingleInstance()) {
    lookup.disabled = true;
    input.disabled = true;
    startButton.disabled = true;
    setBoot('下载中心已在另一个标签页打开。请使用那个页面，或先关闭它再刷新这里。', true);
    return;
  }
  ownsDownloadCenter = true;
  downloadTabIdentity = Promise.resolve()
    .then(async () => {
      const tab = await chrome.tabs.getCurrent();
      return { tabId: tab?.id, windowId: tab?.windowId };
    })
    .catch(() => ({}));
  installDownloadRouteListener();
  const initialRouteSequence = routeSequence;
  await clearStaleOptionalOrigins();
  downloadPermissionReady = await hasDownloadPermissions();
  if (downloadPermissionReady) await ensureMediaRequestHeaders();
  window.addEventListener('pagehide', removeMediaRequestHeaders, { once: true });
  destinationDirectory = await loadDownloadDirectory();
  await refreshDestination();
  let page: number | undefined;
  if (routeSequence === initialRouteSequence) {
    let resumedUrl: string | null = null;
    try {
      const saved = sessionStorage.getItem(RESUME_PARSE_KEY);
      if (saved && isBilibiliVideoUrl(saved)) resumedUrl = saved;
      if (saved) sessionStorage.removeItem(RESUME_PARSE_KEY);
    } catch {}
    if (resumedUrl) {
      input.value = resumedUrl;
      page = pageFromInput(resumedUrl);
    } else {
      const params = new URLSearchParams(location.search);
      const rawUrl = params.get('url');
      const urlParam = rawUrl && isBilibiliVideoUrl(rawUrl) ? rawUrl : null;
      const supplied = params.get('bvid') ?? (urlParam ? bvidFromInput(urlParam) : null);
      page = Number(params.get('p')) || (urlParam ? pageFromInput(urlParam) : undefined);
      if (urlParam) input.value = urlParam;
      else if (supplied) input.value = `https://www.bilibili.com/video/${supplied}${page && page > 1 ? `?p=${page}` : ''}`;
      if (!input.value.trim()) {
        const tabUrl = await openVideoTabUrl();
        if (routeSequence === initialRouteSequence && tabUrl) input.value = tabUrl;
      }
    }
  }
  try {
    const tasks = await listTasks();
    const interrupted = tasks.filter((task) => ['downloading', 'muxing', 'saving'].includes(task.status));
    await Promise.all(interrupted.map((task) => {
      task.status = 'paused';
      task.phase = '上次下载页已关闭，临时文件已保留，可继续下载';
      task.updatedAt = Date.now();
      return saveTask(task);
    }));
    await renderHistory();
    if (downloadPermissionReady) void pumpQueue();
  } catch (error) {
    toast(error instanceof Error ? error.message : '无法读取历史任务');
  }
  if (routeSequence !== initialRouteSequence) return;
  const inputValue = input.value.trim();
  if (!downloadPermissionReady) {
    if (inputValue) setBoot('首次使用下载中心需要授权访问 B 站接口与动态媒体 CDN（浏览器会显示为读取网站数据），请点击“解析”并允许。');
    return;
  }
  if (inputValue && bvidFromInput(inputValue)) {
    await loadVideoFixed(inputValue, page);
  }
}

void boot();
