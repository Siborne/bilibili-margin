<div align="center">

<img src="store/edge/logo-300.png" width="104" height="104" alt="MARGIN icon" />

<h1>MARGIN</h1>

<p><strong>A clearer way to browse Bilibili.</strong></p>
<p>Clean layouts, liquid glass controls and animated backgrounds, with the native playback experience.</p>
<p>给 B 站换一个更清晰的界面。编辑式排版，保留熟悉的原生播放体验。</p>

<p>
  <a href="https://github.com/jiuyang5354/bilibili-margin/releases/latest"><img src="https://img.shields.io/github/v/release/jiuyang5354/bilibili-margin?display_name=release&amp;label=version&amp;color=00aeec" alt="Latest release" /></a>
  <a href="https://addons.mozilla.org/en-US/firefox/addon/%E6%98%A0%E9%97%B4-margin/"><img src="https://img.shields.io/amo/v/margin@jiuyang5354.github.io?label=Firefox%20Add-ons&amp;color=ff7139" alt="Firefox Add-ons" /></a>
  <img src="https://img.shields.io/badge/browser-Edge%20%2F%20Chrome%20%2F%20Firefox-535b66" alt="Edge, Chrome and Firefox" />
  <img src="https://img.shields.io/badge/extension-Manifest%20V3-535b66" alt="Manifest V3" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-535b66" alt="MIT license" /></a>
</p>

<p>
  <a href="https://github.com/jiuyang5354/bilibili-margin/releases/latest">Download</a> ·
  <a href="https://gitee.com/jiuyang5354/bilibili-margin">Gitee mirror</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#features">Features</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="CHANGELOG.en.md">Changelog</a> ·
  <a href="https://github.com/jiuyang5354/bilibili-margin/issues">Report an issue</a>
</p>

<p><a href="README.md">简体中文</a> | <strong>English</strong> | <a href="README.ja.md">日本語</a></p>

</div>

> **About MARGIN**
>
> An open-source Edge / Chrome / Firefox extension for Bilibili's homepage, search, video and reading pages. It keeps the native player, danmaku and comments, while adding themes, filters, favorites shortcuts and a local activity heatmap. Settings and activity records stay on your device; weather uses third-party location and forecast services.

## Preview

| Light homepage | Dark homepage |
| :---: | :---: |
| ![Recommendations and activity heatmap in light mode](store/edge/screenshots/1.png) | ![Recommendations and animated background in dark mode](store/edge/screenshots/2.png) |

<details>
<summary>View the player, command palette, favorites and search</summary>

| Video page | Command palette |
| :---: | :---: |
| ![Video page using the native Bilibili player](store/edge/screenshots/3.png) | ![Search suggestions and commands](store/edge/screenshots/4.png) |

| Favorites | Search |
| :---: | :---: |
| ![Glass folder favorites drawer](store/edge/screenshots/5.png) | ![Redesigned search results](store/edge/screenshots/6.png) |

</details>

Screenshots illustrate the main interfaces; details may differ in the current version.

## Quick start

1. Download [`margin.zip`](https://github.com/jiuyang5354/bilibili-margin/releases/latest/download/margin.zip) from the [latest release](https://github.com/jiuyang5354/bilibili-margin/releases/latest) (or [Gitee Releases](https://gitee.com/jiuyang5354/bilibili-margin/releases) in mainland China) and extract it to a permanent folder.
2. Open `edge://extensions` or `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.
4. Open or refresh [Bilibili](https://www.bilibili.com/).

To update a manual installation, replace the extracted files, click **Reload** on the extension management page, then refresh Bilibili. See the [changelog](CHANGELOG.en.md) for release details.

**Firefox (140+)**: [install from Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/%E6%98%A0%E9%97%B4-margin/) (recommended; permanent, auto-updating). Fallback: download [`margin-firefox.zip`](https://github.com/jiuyang5354/bilibili-margin/releases/latest/download/margin-firefox.zip) (direct link, always the latest; also mirrored on [Gitee Releases](https://gitee.com/jiuyang5354/bilibili-margin/releases)), open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select the zip; temporary add-ons are removed when Firefox restarts.

Other Chromium browsers (Brave, Opera, Vivaldi, Arc and others) can follow the Chrome steps but are not individually tested. Safari is not supported yet.

### Try a development build

For stable builds, use the stores above or the [latest GitHub release](https://github.com/jiuyang5354/bilibili-margin/releases/latest). To try changes from [dev](https://github.com/jiuyang5354/bilibili-margin/tree/dev), sign in to GitHub, open the most recent successful [dev build](https://github.com/jiuyang5354/bilibili-margin/actions/workflows/build.yml?query=branch%3Adev+event%3Apush), then download and extract **dev-preview** under **Artifacts**.

- Chrome / Edge (Chromium 111 or later): extract the inner `margin.zip`, enable developer mode on the extensions page and load the folder containing `manifest.json`.
- Firefox: open `about:debugging#/runtime/this-firefox` and load the inner `margin-firefox.zip` as a temporary add-on. Load it again after restarting Firefox.

Include the build link when reporting a preview issue so maintainers can identify the commit. See the [contributor guide](CONTRIBUTING.md#development-and-stable-releases) for PR targets and the stable release process.

## Features

| Area | What it offers |
| --- | --- |
| Home and search | Personalized recommendations, popular videos, infinite scrolling, refresh, and filters for keywords, uploaders, view counts and duration. |
| Native playback | Redesigned titles, uploader cards, episode lists and recommendations, while retaining the native player, danmaku, comments, quality and fullscreen controls. |
| Browser downloads | On regular video pages, open Download Center from the top bar, floating menu or command palette. Choose a part, a quality available to the signed-in account, and full video, video-only or audio-only output. A serial queue can take multiple videos or all parts of a multipart video at once. Files go to the browser downloads directory by default, or to a selected folder remembered by the extension. DASH tracks are losslessly remuxed into MP4/M4A entirely in the browser, with no desktop companion or transcoding. Downloads use node speed tests, range resume, refreshed signed URLs and CDN fallback. Download permissions are requested only on first use of Download Center, so users who never download keep the existing install permission footprint. |
| Listening mode | Open the headphones shortcut on video pages to switch between video/danmaku and cover/lyrics views, display a live spectrum or waveform, use captions or local lyrics, and share the home background settings. |
| Danmaku airborne | Optional, off by default: danmaku that mention a time (such as "03:20" or "jump to 2:15") get an underline. Click to seek, with undo available. Parsed entirely on your device, with no network requests. |
| Favorites and watch later | Glass folder cards, watch-later lists, viewing progress and video context menus. |
| Activity | Year and month heatmaps, first opening time and daily usage, viewing-history backfill and data-source labels. |
| Reading and account pages | Reading layouts for posts, opus articles and columns, plus matching interfaces for spaces, history, feeds and messages; private chats support image preview/sending and native Bilibili emoji selection. |
| Appearance | Light, dark and system themes; 13 animated backgrounds, custom images and intensity controls, including Gateway flow and click shockwaves. |
| Shortcuts | Search suggestions, command palette, hover previews, a flippable profile card and an editable-city weather widget. |
| Local data | Settings and activity records stored locally, with JSON import and export. |

Some account features require a Bilibili login. Availability also depends on Bilibili's APIs, permissions and regional restrictions.

Right-click a conversation in Messages to remove it after confirmation. In the HD video sidebar, Reply opens the native editor for that comment.

On a video page, use the queue button or press Alt+Q. Up to 200 videos can be added across tabs, with one entry per BV ID. Open the list inside listening mode to play or remove a track and select list repeat, shuffle, or repeat one. Shuffle plays each track once per round. A one-item list stops unless repeat one is selected. Track changes keep the page URL and use the native player for video and danmaku. Exiting restores the original video.

Listening mode loads on first use and starts audio analysis during playback. Lyrics can come from loaded player captions, imported LRC/text files, or the original video image. Select the return-to-playback control or press Esc to exit.

## FAQ

### How do I return to the original interface?

Choose the original-page option in the header menu, or add `?margin=off` to the page URL. You can also disable MARGIN from its popup.

### Does MARGIN replace the player or change my account?

Bilibili's native player handles playback. MARGIN requests page data using your current Bilibili session; favorites and watch-later actions still use Bilibili's APIs.

### Does it update automatically?

Manually loaded extensions need the update steps above. The popup checks for newer GitHub releases when external services are enabled. If the GitHub API rate-limits a check, Settings shows when you can retry and offers a permission-based release-page check or a link to Gitee downloads. Versions installed from Edge Add-ons receive approved updates through the browser.

### Do backgrounds keep animating?

On visible pages with GPU acceleration, built-in animated backgrounds generally keep moving while you scroll or open drawers. Live wallpapers from the library pause briefly during scrolling. The standard watch page pauses background rendering during video playback. Listening mode has separate controls. Backgrounds pause in hidden tabs and respect reduced-motion preferences. Software rendering retains a static safeguard to avoid slowing the page. The opening animation temporarily suspends the covered background. Rendering adapts to device and page load; a fixed 60fps is not guaranteed in every scenario. See the [performance notes](docs/performance-v0.31.0.md).

## Privacy

From 0.6.4, optional external services and recent-search storage are off by default under Settings → Privacy. Allow external services to enable weather and manual update checks. Opted-in searches stay in extension storage, capped at eight entries with 30-day expiration and cleanup on read. App-feed authorization lasts for the current browser session by default. Enabling “Remember authorization” stores it on this device for up to 30 days or until the Bilibili authorization expires, whichever comes first.

When enabled, advertisement skipping uses explicit ad chapter titles from Bilibili. Unmarked sections play normally, and each skip can be undone. This setting is off by default.

The developer does not operate an analytics or data-collection server. Settings, activity records and custom background images stay on your device; exported backups are yours to store.

Weather requests use `ipwho.is` for an approximate city. Supported Chinese cities prefer observations and daily forecasts from the National Meteorological Center at `www.nmc.cn`; unavailable hourly forecasts and precipitation probabilities are omitted. Overseas cities or unavailable domestic data use Open-Meteo. Providers receive only the IP, city, station code or coordinates needed for those requests. Bilibili account details, favorites and viewing history are not sent to weather providers. Read the [privacy policy](PRIVACY.md).

MARGIN is an independent open-source project, **not an official Bilibili product and not affiliated with Bilibili**.

## Development and contributions

Use Node.js 22 to install dependencies and build:

```bash
npm ci
npm run build
```

Load `dist/` as an unpacked extension. In an environment with the `zip` command, `npm run pack` creates `margin.zip`.

The project uses native TypeScript, CSS and Shadow DOM. Vite splits page modules by route, a background service worker merges activity timing, and Chinese fonts are split by character range.

[Issues and suggestions](https://github.com/jiuyang5354/bilibili-margin/issues) are welcome. Include the page URL, reproduction steps and screenshots for interface changes, and preserve native playback when modifying video pages. See [design references and credits](docs/design-references.en.md) for third-party attribution.

## License

[MIT License](LICENSE) © 2026 jiuyang5354. Third-party components, fonts and assets retain their respective terms; see [design references and credits](docs/design-references.en.md) and [font licenses](public/fonts/FONTS-LICENSES.md).
