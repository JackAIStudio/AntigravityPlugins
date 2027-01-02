# Antigravity Media Preview

解决 Antigravity 桌面版右侧栏 `File Viewer` 打开超出原生展示体积上限（如音视频超过 `200MB`、图片与 PDF 超过 `20MB`）或原生白名单不支持的 `.mov / .mkv / .heic / .tiff / .aiff` 等常见本地媒体文件时报错的问题，提供基于本机 `127.0.0.1` HTTP Range 分片流媒体的通用预览体验（视频 / 音频 / 图片 / PDF），并支持按需生成兼容预览代理缓存（绝不修改原文件）。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已验证 **2.37.0**、**2.43.1**）。这是纯本地运行时界面增强，不修改客户端安装包。

> 注：Antigravity `2.33.0+` 已将原生常规音视频预览上限提升至 `200MB`，`2.42.0+` 已原生支持图片双指缩放平移。本插件仅在原生明确报超限或 `Preview is not available for this file type.` 时自动接管（如超 200MB 大视频、达芬奇 `.mov` / `.mkv` / ProRes 兼容代理、超 20MB 大图与大 PDF、`.heic` / `.tiff` / `.aiff`），绝不干扰原生正常预览。

## 功能

1. **四大类大媒体与非原生格式流式预览**：
   - **大视频 & 后期成片（Video）**：支持 `.mp4 / .mov / .m4v / .webm / .ogv / .3gp` 通过本机 HTTP `206 Partial Content` 分片直通秒播（包括达芬奇导出的 `>100MB` 10-bit HEVC + 24-bit LPCM `.mov`，实测 ~120ms 首帧秒开、任意拖动进度条零卡顿）；同时支持 `.mkv / .avi / .flv / .wmv / .ts / .mts / .m2ts` 与 ProRes 等非原生编码自动生成兼容 MP4 代理播放。
   - **大音频母带（Audio）**：支持超过 20MB 的 `.wav / .mp3 / .m4a / .aac / .ogg / .opus / .flac` 流式直通播放，以及 `.aiff / .aif / .caf / .wma / .amr` 自动转为 AAC 轻量代理播放。
   - **超大图与 Mac 原生图片（Image）**：支持超过 20MB 的 `.png / .jpg / .webp / .gif / .avif / .bmp / .svg` 直接流式展示，以及 `.heic / .heif / .tif / .tiff` 借助 macOS 原生 `/usr/bin/sips` 极速转 PNG 预览；内置参考 VS Code Media Preview 风格的**滚轮缩放（10%–800%）、双击切换适应 / 1:1、放大拖拽平移、不失真独立透明棋盘格/深浅色底色切换**与像素尺寸显示。
   - **超大 PDF（PDF）**：超过 20MB 的 `.pdf` 通过本机流式 HTTP 内联响应，直接调用 Chromium 内置高性能 PDF 查看器翻页、缩放与检索。
2. **两级智能兼容代理管线（不修改原文件，自动 LRU 清理）**：
   - **优先零转码直通**：浏览器能直接解码的格式（含 `.mp4 / .mov / .webm / .wav / .png / .pdf`）完全不转码、不拷贝磁盘。
   - **运行期自动自愈降级**：直通播放如遇解码失败或黑屏（无画面），自动先尝试极速重封装（`-c:v copy -c:a aac -movflags +faststart`，画面无损、百兆成片 <1 秒），仍不兼容再自动使用 macOS `h264_videotoolbox` 硬件加速（回退 `libx264`）生成通用 H.264 代理；底部栏也随时提供手动「兼容代理」「用默认应用打开」「Reveal in Finder」快捷入口。
   - **无 `ffmpeg` 机器照常可用**：直通大视频/音频/图片/PDF，以及基于 macOS 系统内置 `sips`（HEIC/TIFF）和 `afconvert`（AIFF/CAF）的转换完全零外部依赖；安装 `ffmpeg` 后自动解锁 MKV/ProRes/AVI 等全格式代理。
   - **智能缓存管理**：代理缓存独立存放在 `~/Library/Caches/Antigravity Media Preview`，按文件路径 + 大小 + 修改时间哈希复用，自动 LRU 控制在 1GB / 7 天内，也支持 `npm run clear-cache` 一键清空。
3. **与 `antigravity-video-sound` 天然无感联动 & 严格生命周期**：
   - 右侧栏以无侵入覆盖层挂载标准 `<video controls autoplay>`（绝不删除或破坏 React 原生节点），如果你同时安装了 [antigravity-video-sound](../antigravity-video-sound/README.md)，它会自动接管默认有声 / 记住上次音量、在顶栏挂载喇叭按钮、并在收起侧边栏时自动消音暂停。
   - 未安装 `video-sound` 时，本插件同样内置侧边栏隐藏/窗口切后台自动暂停保护，杜绝后台放音。
   - 切换标签页、点击原生 `Refresh`、文件被删或关闭窗口时，立即释放流连接、撤销临时 Token 并中止在途转码任务。
   - 仅在原生无法预览（超 20MB 或 `Preview is not available for this file type.`）且为合法本地媒体文件时介入；绝不干扰原生 `<20MB` 预览、绝不误伤代码文件（含 `>20MB` `.ts` 源码）与压缩包，SSH 远程窗口自动跳过。

## 使用与安装

无需安装 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

修改源码后再次运行 `install:local` 更新安装副本。

从 Finder 双击仓库根目录中的 [open-antigravity.command](../../open-antigravity.command) 启动客户端。应用更新后如果插件消失，先退出 Antigravity，再用此启动器打开。

```sh
npm run clear-cache
npm run disable
npm run enable
npm run uninstall:local
```

安装位置：`~/Library/Application Support/Antigravity Media Preview`。
缓存位置：`~/Library/Caches/Antigravity Media Preview`（自动 LRU 限额 1GB / 7 天）。
自启动服务：`~/Library/LaunchAgents/local.antigravity.media-preview.plist`。
日志位置：`~/Library/Logs/Antigravity Media Preview`。

## 实现与安全

- **本机受限流媒体服务**：`daemon.mjs` 仅在 `127.0.0.1` 随机端口启动纯 Node.js `http` Range 服务（完整实现 RFC 7233 `206 Partial Content` / `416` / `HEAD` 与断连即时 `stream.destroy()` 防句柄泄漏）。
- **Capability Token 鉴权**：服务端不接受 URL 中的任意磁盘路径；仅通过主文档同源受限 CDP binding（一次性 UUID 握手）接收文件路径、经白名单与 `fs.realpathSync` 校验后签发 192-bit 高熵随机 Token，同时校验 `Origin` 仅放行本机回环地址，防止外部网页探测。
- **无 shell 命令调用**：`ffmpeg` / `ffprobe` / `sips` / `afconvert` 与 `/usr/bin/open` 全部使用参数数组调用，彻底杜绝含空格、中文或特殊字符路径的注入风险。
- **洁净卸载**：停用或卸载时调用 `remove()` 移除所有覆盖层、样式、事件监听与 CDP binding，并关闭本地流媒体端口与在途转换进程。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 右侧栏 File Viewer 超限/不支持格式识别、无侵入覆盖层、Video/Audio/Image/PDF 预览器、图片缩放平移与自动降级 |
| `media-preview.mjs` | 版本与路径校验、媒体分类、RFC 7233 Range 解析、`ffprobe` 探测、`ProxyCacheManager` 兼容转换与 LRU 缓存、`MediaStreamServer` |
| `daemon.mjs` | 本机 Range 流媒体服务启动、CDP 窗口发现与注入、受限 binding 调度与生命周期管理 |
| `manage.mjs` | macOS LaunchAgent 本地安装、状态查看（含工具链与缓存占用）与缓存清理 |
| `media-preview.test.mjs` | Range 协议、Token 安全、LRU 缓存、前端全类型预览及 `video-sound` 联动端到端单元测试 |
