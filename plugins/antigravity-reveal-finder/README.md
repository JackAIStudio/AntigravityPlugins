# Antigravity Reveal Finder

为 Antigravity 桌面版中的所有本机文件与文件夹引用（聊天回复里的总目录/子目录、图片、文本、视频、工具步骤胶囊、内联图片缩略图、用户消息媒体附件、顶部路径面包屑、右侧文件树与变更文件列表）补齐原生 macOS 右键菜单，提供一键 **`Reveal in Finder`**、**`Open`** 与 **`Copy Path`**。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0** 实测验证）。这是纯本地运行时界面增强，不修改客户端安装包。

## 功能

1. **原生 macOS 右键菜单**：
   - 在任意指向本机文件或文件夹的元素上点击鼠标右键，不再只有灰色的 `Copy`，直接弹出与客户端原生完全一致的 macOS 原生上下文菜单（不可用时自动降级为自适应深浅色浮层菜单）：
     - **`Reveal in Finder`**：在访达（Finder）中直接定位并高亮选中该目录、图片、文本或视频。
     - **`Open`**：使用系统默认方式打开（文件夹直接进入，图片用预览、视频用默认播放器、文本用默认编辑器）。
     - **`Copy Path`**：一键复制解码后的本机绝对路径（含空格与中文），并在右下角弹出轻提示。
     - **`Copy`**（按需显示）：如果当前页面有划选文字，自动保留 `Copy` 选项，不打断划词复制。
2. **全场景覆盖**：
   - **聊天正文链接与胶囊（`[data-uri]` / `<a href="file://...">`）**：覆盖 Markdown 引用的总目录、子目录、图片（`.jpg/.png`）、文本（`.txt/.md/.json`）、视频（`.mov/.mp4`）、带 `#L10-L20` 行号锚点的代码链接、用户 `@file` 胶囊与工具调用步骤胶囊。
   - **右侧预览区顶部路径面包屑（`[data-uri]`）**：右键任意一级父目录或当前文件名即可直接定位。
   - **右侧文件浏览器与变更文件列表**：覆盖目录树 `[role="treeitem"]` 与 Review Changes `[data-testid="changed-file-row"]`。
   - **聊天气泡图片卡片与媒体附件**：覆盖聊天内联图片缩略图 `[data-testid="image-strip-tile"]`、用户消息附件卡片与输入框附件预览（若包含本机路径）。
3. **零误伤原生交互与安全校验**：
   - 仅处理合法本机路径；自动放行网页链接（`http://` / `https://`）、会话链接、左侧边栏项目/会话菜单、普通输入框编辑区、File Viewer 代码正文菜单与全屏图片/视频查看器菜单；SSH 远程窗口自动跳过。
   - 点击 `Reveal in Finder` / `Open` 时后台先用 `fs.lstatSync` 校验路径存在性，若文件已被移动或删除会在右下角明确提示原因，避免静默无反馈。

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
npm run disable
npm run enable
npm run uninstall:local
```

安装位置：`~/Library/Application Support/Antigravity Reveal Finder`。
自启动服务：`~/Library/LaunchAgents/local.antigravity.reveal-finder.plist`。
日志位置：`~/Library/Logs/Antigravity Reveal Finder`。

## 实现与安全

- 前端 `client.js` 在捕获阶段只读识别目标元素是否指向本机文件或目录；未命中时完全放行给客户端原生菜单，命中时拦截全局默认的灰色 `Copy` 菜单并调用客户端原生 `window.electronNative.showContextMenu` 渲染系统菜单。
- `Reveal in Finder` 与 `Open` 请求仅在主文档 origin 的受限 CDP binding 上传递一次性 UUID `requestId`，由后台 `daemon.mjs` 读取并经 `reveal-finder.mjs` 校验本机路径存在后，以无 shell 参数数组调用 `/usr/bin/open -R <path>` 或 `/usr/bin/open <path>`（杜绝中文、空格、引号注入）；当后台不可达时，`Reveal in Finder` 自动回退客户端原生 `window.electronNative.revealInFilePicker`。
- 停用或卸载时调用 `remove()` 完整移除事件监听、菜单节点、Toast 与 CDP binding，不留残留。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 多场景本机文件路径识别、原生/降级右键菜单渲染、剪贴板复制与轻提示 |
| `reveal-finder.mjs` | 版本校验、本机 Hub 发现、本地路径解码/编码、存在性校验与 `/usr/bin/open` 调用 |
| `daemon.mjs` | 本机窗口发现、CDP 注入、受限 binding 请求处理与生命周期同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `reveal-finder.test.mjs` | 路径解码、文件/目录校验、命令参数以及前端右键菜单端到端单元测试 |
