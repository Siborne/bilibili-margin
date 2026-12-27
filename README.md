<div align="center">

<img src="store/edge/logo-300.png" width="104" height="104" alt="映间 MARGIN 图标" />

<h1>映间 MARGIN</h1>

<p><strong>给 B 站换一个更清晰的界面。</strong></p>
<p>编辑式排版、液态玻璃控件、动态背景，保留熟悉的原生播放体验。</p>
<p>A quieter interface for Bilibili, with clean layouts, liquid glass controls and animated backgrounds.</p>

<p>
  <a href="https://github.com/jiuyang5354/bilibili-margin/releases/latest"><img src="https://img.shields.io/github/v/release/jiuyang5354/bilibili-margin?display_name=release&amp;label=version&amp;color=00aeec" alt="最新版本" /></a>
  <a href="https://addons.mozilla.org/en-US/firefox/addon/%E6%98%A0%E9%97%B4-margin/"><img src="https://img.shields.io/amo/v/margin@jiuyang5354.github.io?label=Firefox%20Add-ons&amp;color=ff7139" alt="Firefox 附加组件商店" /></a>
  <img src="https://img.shields.io/badge/browser-Edge%20%2F%20Chrome%20%2F%20Firefox-535b66" alt="支持 Edge、Chrome 和 Firefox" />
  <img src="https://img.shields.io/badge/extension-Manifest%20V3-535b66" alt="Manifest V3" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-535b66" alt="MIT 许可" /></a>
</p>

<p>
  <a href="https://github.com/jiuyang5354/bilibili-margin/releases/latest">下载扩展</a> ·
  <a href="https://gitee.com/jiuyang5354/bilibili-margin">Gitee 镜像</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能">功能</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="CHANGELOG.md">更新日志</a> ·
  <a href="https://github.com/jiuyang5354/bilibili-margin/issues">反馈问题</a>
</p>

<p><strong>简体中文</strong> | <a href="README.en.md">English</a> | <a href="README.ja.md">日本語</a></p>

</div>

> **English summary**
>
> MARGIN is an open-source Edge / Chrome / Firefox extension that redesigns Bilibili's homepage, search, video and reading pages. It keeps the native player, danmaku and comments, while adding themes, recommendation filters, favorites shortcuts and a local activity heatmap. Settings and activity records stay on your device; weather uses third-party location and forecast services. Read the [full English README](README.en.md).

## 界面预览

| 浅色首页 | 暗色首页 |
| :---: | :---: |
| ![浅色主题下的推荐流与足迹热力图](store/edge/screenshots/1.png) | ![暗色主题下的推荐流与动态背景](store/edge/screenshots/2.png) |

<details>
<summary>查看播放页、命令面板、收藏夹和搜索页</summary>

| 播放页 | 命令面板 |
| :---: | :---: |
| ![保留 B 站原生播放器的播放界面](store/edge/screenshots/3.png) | ![搜索联想与快捷命令](store/edge/screenshots/4.png) |

| 收藏夹 | 搜索页 |
| :---: | :---: |
| ![玻璃文件夹样式的收藏夹抽屉](store/edge/screenshots/5.png) | ![重新排版的搜索结果](store/edge/screenshots/6.png) |

</details>

截图展示主要界面，具体样式以当前版本为准。

## 快速开始

1. 从 [最新版本](https://github.com/jiuyang5354/bilibili-margin/releases/latest) 下载 [`margin.zip`](https://github.com/jiuyang5354/bilibili-margin/releases/latest/download/margin.zip)（国内可从 [Gitee 发行版](https://gitee.com/jiuyang5354/bilibili-margin/releases) 下载），解压到固定文件夹。
2. 打开 `edge://extensions` 或 `chrome://extensions`，开启**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择包含 `manifest.json` 的文件夹。
4. 打开或刷新 [B 站](https://www.bilibili.com/)。

更新手动安装版时，将新版解压到原来的文件夹，在扩展管理页点击**重新加载**，再刷新 B 站。详细变化见[更新日志](CHANGELOG.md)。

**Windows 文件夹版自动更新（可选）**。把 [Update-MarginUnpacked.ps1](scripts/Update-MarginUnpacked.ps1) 单独保存到扩展目录之外，在 Windows PowerShell 5.1 中运行，将示例路径换成已加载的扩展文件夹。

```powershell
.\Update-MarginUnpacked.ps1 -ExtensionDir 'D:\Extensions\margin' -CheckOnly
.\Update-MarginUnpacked.ps1 -ExtensionDir 'D:\Extensions\margin'
```

加 `-InstallTask` 可为当前用户创建每三天中午检查一次的计划任务。请保留脚本路径，可在任务计划程序中删除对应的 `MARGIN update` 任务。脚本核对官方 Release 的 SHA-256，遇到新增权限会暂停，原因记录在扩展目录旁的 `margin-update-*.log`。成功后在浏览器中重新加载扩展。原文件保存在同级的 `margin.backup-旧版本号`（前缀随目录名变化），确认新版可用后可自行清理。如替换时意外断电，可将备份目录改回原名恢复。

**Firefox（140 及以上）**：从 [Firefox 附加组件商店安装](https://addons.mozilla.org/en-US/firefox/addon/%E6%98%A0%E9%97%B4-margin/)（推荐，可长期使用并自动更新）。备用方式：下载 [`margin-firefox.zip`](https://github.com/jiuyang5354/bilibili-margin/releases/latest/download/margin-firefox.zip)（直链，始终是最新版；国内可从 [Gitee 发行版](https://gitee.com/jiuyang5354/bilibili-margin/releases) 下载），打开 `about:debugging#/runtime/this-firefox`，点击**临时载入附加组件**，选择这个 zip；临时载入的扩展在重启 Firefox 后会被移除。

其他 Chromium 内核浏览器（Brave、Opera、Vivaldi、Arc 等）可以按 Chrome 的步骤安装，但未逐一测试。Safari 暂不支持。

### 开发版尝鲜

稳定版可从上方商店或 [GitHub Latest](https://github.com/jiuyang5354/bilibili-margin/releases/latest) 安装。想试用 [dev 分支](https://github.com/jiuyang5354/bilibili-margin/tree/dev) 的改动，请登录 GitHub，打开[开发版构建记录](https://github.com/jiuyang5354/bilibili-margin/actions/workflows/build.yml?query=branch%3Adev+event%3Apush)，选择最近一次成功的构建，在 **Artifacts** 下载并解压 **dev-preview**。

- Chrome / Edge（Chromium 111 及以上）：再解压其中的 `margin.zip`，在扩展管理页开启开发者模式，加载含 `manifest.json` 的文件夹。
- Firefox：在 `about:debugging#/runtime/this-firefox` 临时载入其中的 `margin-firefox.zip`，重启浏览器后需重新载入。

尝鲜包按提交构建，反馈时请附上构建记录链接。日常 PR 和稳定版发布流程见[贡献指南](CONTRIBUTING.md)。

## 功能

| 模块 | 可以做什么 |
| --- | --- |
| 首页与搜索 | 个性推荐、热门视频、无限加载、换一批，以及关键词、UP 主、播放量和时长过滤。 |
| 原生播放 | 重新排版标题、UP 主卡片、选集与推荐列表，保留原生播放器、弹幕、评论、清晰度及全屏操作。 |
| 浏览器下载 | 在普通视频页的顶栏、浮动菜单或命令面板打开下载中心，可选择分 P、当前账号可用画质，以及完整视频、仅视频或仅音频。支持串行下载队列，可连续加入多个视频或一键下载全部分 P；成品默认保存到浏览器下载目录，也可选择并记住自定义文件夹。DASH 音视频在浏览器内无损封装为 MP4／M4A，不调用桌面程序、不转码；媒体不会上传。支持节点测速、Range 续传、签名地址刷新和 CDN 回退。下载相关权限只在首次使用下载中心时按需申请，不使用下载功能的用户不会增加安装权限。 |
| 课程 | 在「设置 → 搜索与顶栏 → 顶栏入口」开启，默认关闭。书本图标打开已购课程。课程播放器支持宽屏、网页全屏、原生全屏，以及浏览器支持时的画中画。 |
| 聆听模式 | 从视频页顶栏的耳机按钮进入，可切换视频／弹幕和封面／歌词视图，显示实时频谱或声波，支持字幕与本地歌词，背景跟随首页设置。 |
| 弹幕空降 | 可选，默认关闭；认得出时间点的弹幕（如「03:20」「空降 2:15」）加下划线，点击跳转后可撤销。只在本机解析弹幕文本，不联网。 |
| 收藏与稍后再看 | 玻璃文件夹收藏抽屉、稍后再看列表、观看进度和视频右键菜单。 |
| 足迹 | 年 / 月热力图、每日首次打开时间与停留时长、观看历史补全、数据来源提示。 |
| 阅读与账号页面 | 动态、图文、专栏的阅读布局，以及个人空间、历史、动态流和消息页面的统一界面；私信支持图片预览发送和原版表情选择。 |
| 外观与背景 | 亮色、暗色、跟随系统；13 款动态背景、自定义图片与强度调节，包含汇流和点击冲击波。 |
| 快捷操作 | 搜索联想、命令面板、悬停预览、可翻面的头像工牌和可修改城市的天气卡片。 |
| 本地数据 | 设置与足迹保存在本机，可导出和导入 JSON 备份。 |

部分账号功能需要登录 B 站；是否可用也受 B 站自身的接口、权限与地区限制影响。

消息中心支持右键会话并确认从列表移除。视频页 HD 右栏的「回复」打开对应评论的原生输入框。

在视频页点击「加入列表」或按 Alt+Q，可从多个标签页加入最多 200 首，同一 BV 号只保留一次。进入聆听模式后打开「列表」即可选歌、移除歌曲或切换播放模式。列表循环在末尾回到开头，随机模式每轮不重复；只有一首时播完停止，选择单曲循环则重播。切歌时地址栏保持原样，原生播放器提供画面和弹幕，退出后恢复原视频。

聆听模式在首次点击时加载，播放时自动启用音频分析。歌词可使用播放器已加载的字幕、导入的 LRC／文本，或视频原画中的歌词。点击「返回普通播放」或按 Esc 退出。

## 常见问题

### 怎么临时回到 B 站原版？

在顶栏菜单选择**原版**，或在页面链接中添加 `?margin=off`。也可以在扩展弹窗中关闭 MARGIN。

### 会替换播放器或影响我的账号吗？

播放仍由 B 站原生播放器负责。扩展使用你当前的 B 站登录状态请求页面所需的数据；收藏、稍后再看等操作仍通过 B 站接口完成。

### 会自动更新吗？

手动加载的解压版需要按上面的步骤更新。允许外部辅助服务后，弹窗会提示 GitHub 新版本。遇到 GitHub API 限流时，设置会显示重试时间，也可选择授权按 GitHub 发布页检查，或打开 Gitee 下载页。从 Edge 商店安装的版本由浏览器分发审核通过的更新。

### 动态背景是否一直运行？

页面可见且有显卡加速时，内置动态背景通常在滚动和打开抽屉时继续绘制。壁纸库的动态壁纸会在滚动时短暂停顿。普通播放页的视频播放期间会暂停背景绘制，聆听模式另有控制。标签页隐藏时暂停，并遵循系统的“减少动态效果”设置。无显卡加速时保留静态保护，避免软件绘制拖慢页面。开场动画覆盖页面时会暂缓底层背景绘制。渲染采用自适应调度，实际帧率取决于设备和页面负载，不保证所有场景固定 60fps。参见[性能说明](docs/performance-v0.31.0.md)。

## 隐私

开发者不运营统计或数据收集服务器。设置、足迹与自定义背景保存在本机；导出备份由你自行保存。

0.6.4 起，「设置 → 隐私」中的外部辅助服务和最近搜索记录默认关闭。允许外部辅助服务后可使用天气和手动版本查询。最近搜索开启后只存扩展内，最多 8 条，30 天过期并在读取时清理。App 推荐流授权默认仅保留在当前浏览器会话。开启「记住授权」后可在本机保存最多 30 天，以 B 站授权有效期为上限。

天气功能会请求 `ipwho.is` 获取粗略城市定位；国内城市优先从中央气象台 `www.nmc.cn` 获取实况和日预报，缺失的逐小时预报与降水概率不显示。海外或国内来源不可用时沿用 Open-Meteo；这些服务会收到必要的 IP、城市、站点代码或坐标信息。B 站账号、收藏与观看历史不会发送给天气服务。完整说明见[隐私政策](PRIVACY.md)。

「跳过视频内广告」默认关闭。开启后可自动跳过 B 站视频明确标注的广告章节，支持撤销。未标记的片段正常播放。

本扩展为独立开源项目，**非 bilibili 官方产品，与哔哩哔哩无关联**。

## 开发与贡献

使用 Node.js 22 安装依赖并构建：

```bash
npm ci
npm run build
```

构建结果在 `dist/`，可直接作为解压扩展加载。在提供 `zip` 命令的环境中运行 `npm run pack`，会生成 `margin.zip`。

页面使用原生 TypeScript、CSS 和 Shadow DOM；Vite 按路由拆分页面模块，后台 service worker 负责合并足迹计时，中文字体按字符范围分包。

欢迎[报告问题或提出建议](https://github.com/jiuyang5354/bilibili-margin/issues)。提交界面修改时，请附上页面地址、复现步骤和截图；修改播放页时保留 B 站原生播放能力。设计来源与第三方署名见[设计参考与致谢](docs/design-references.md)。
- 21st「Video Player」（chetanverma16）：播放器浮动控制坞（v0.40.0）
- 21st「Post Card」（shadcnui-blocks）：播放页播放器 + 互动 + 简介合成一张卡片（v0.41.0）
- 21st「Comment Thread」（klyv-ui）：楼中楼对话树的限深缩进与细引导线（v0.49.0）

## 许可

[MIT License](LICENSE) © 2026 jiuyang5354。第三方组件、字体与素材的许可分别见[设计参考与致谢](docs/design-references.md)和[字体许可说明](public/fonts/FONTS-LICENSES.md)。
