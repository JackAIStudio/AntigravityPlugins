# Antigravity File Drop

为**拖入**或 **`Cmd+C / Cmd+V` 粘贴**进 Antigravity 输入框的本机文件与文件夹提供完整增强与路径兜底：在 macOS 上多文件粘贴被 Chromium / 原生单文件粘贴逻辑漏收时，自动把符合原生限制的剩余图片与文件补送进原生多文件附件管线（一次最多补满 5 个且严格控制在 20MB 总大小预算内）；当项确实超出原生能力（例如视频/文件超过 20MB、PDF/Office 超过 10MB、格式不支持、超出 5 个附件上限、文件夹粘贴/附加失败或视频解码静默失败）时，自动将加双引号的本机绝对路径独占一行写入输入框，无闪烁收起非阻断的原生 `Invalid Media` 卡片与 `Upload exceeds size limit` 超限弹窗，归还焦点并在右下角展示 3 秒自动消失的温和轻提示。

当前版本 **1.3.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0**、**2.42.0**、**2.43.1** 实测验证）。这是纯本地运行时界面增强，不修改客户端安装包。

## 功能

1. **多文件 `Cmd+C / Cmd+V` 粘贴自动补送原生附件管线**：
   - 在 macOS Finder 复制多张照片或多个允许的文件后直接按 `Cmd+V` 粘贴进输入框，原生受限于 Chromium 剪贴板单文件暴露与单文件 `handleMediaPaste` 通常只会接收 1 项；
   - 插件通过本机 `daemon.mjs` 按需读取 macOS 系统剪贴板真实文件 URL 列表，对其中**本身符合原生附件限制**的剩余文件（20MB 内图片/音频/MP4/WebM/ZIP、10MB 内 PDF/Office、1MB 内文本），按短时效一次性白名单读取字节并送入输入框原生多文件上传管线（优先复用原生隐藏 `<input type="file" multiple>`，回退防重入合成拖放），让 5 张照片一次全部成为真正的原生图片附件；
   - 自动扣除已有附件数与原生预留项，严格遵守原生 5 项数量上限与 19.5MB 总大小安全预算，避免触发锁死发送按钮的 `Total media size exceeds 20MB limit` 阻断弹窗；超槽位或超预算的项自动优雅转为本地路径并在轻提示中写明原因。
2. **拖拽 + 粘贴全场景路径兜底与自适应多图等待**：
   - 原生能正常接收的文件（例如 20MB 以内的图片/音视频、10MB 以内的 PDF、能转为原生 `@file` 胶囊的代码/文档）完全走原生管线，插件不重复插入路径；
   - 多张高分辨率大图直接拖拽入框时，异步等待窗口会根据并行图片数量与附件落地进度自适应延长（单张维持 1.8 秒，多张最多顺延至 5~6.5 秒），避免大图并行压缩稍慢时被误转为路径；
   - 若原生粘贴将 Finder 附带的纯文本文件名（如 `FolderA` 或多行文件名）顺手写入输入框，插件会在严格校验后第一时间精准剥离；
   - 自动避开普通纯文本、系统截图（无文件 URL）、`Cmd+Shift+V` 纯文本粘贴以及搜索框/弹窗等无关输入框。
3. **温和轻提示替代常驻报错卡片与超限模态弹窗**：
   - 兜底成功后，自动点击输入框上方非阻断的原生 `Invalid Media` 卡片关闭按钮，并在拖放/粘贴事务期间零闪烁静默关闭非阻断的 `Upload exceeds size limit` / `Too many files to upload` / `Folder is nested too deeply` 模态弹窗（连同背景遮罩），自动把光标焦点归还输入框；
   - 在窗口右下角弹出独立 Shadow DOM 轻提示，用简明中文说明转为路径的原因（如「超出原生 20MB 附件限制」「已达原生附件数量上限」「为避免超出原生 20MB 总大小限制」），约 **3.2 秒后自动淡出消失**（鼠标悬停暂停倒计时，支持手动关闭）；
   - **真正阻断发送的报错绝不误关**：如 `Total media size exceeds 20MB limit`、`Combined attachments can't exceed 20 MB per message.` 或 `Videos must be at least 1 second long` 这类因附件栏超限锁死发送按钮的报错卡片与 `total_size` 弹窗，以及手动点击上传按钮触发的弹窗和非 `Invalid Media` 卡片（如 `Error fetching MCP prompt`）均完整保留。
4. **加引号、独占一行的路径排版与混合场景支持**：
   - 无法接收的项自动格式化为 `"/abs/path/to/file.mov"`（若路径本身含双引号而无单引号，则改用单引号包裹）；
   - **空输入框**：从第一行写入路径并在末尾预留一个空行，光标落在新行方便直接打字；若紧接着连续拖入或粘贴，自动复用末尾空行不留多余间隔；
   - **已有内容（文字或 `@` 胶囊）**：在内容末尾另起新行追加路径（若末尾本身已是空行则直接复用），光标停在末尾方便直接发送；
   - 一次拖入或粘贴「3 张截图 + 80MB 大视频 + 文件夹」时，3 张截图全部进入原生图片附件，仅对大视频与文件夹按顺序追加路径；仅在本地窗口启用，SSH 远程窗口自动跳过，不干扰侧边栏会话拖拽（`antigravity-convo-drop`）。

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

安装位置：`~/Library/Application Support/Antigravity File Drop`。
自启动服务：`~/Library/LaunchAgents/local.antigravity.file-drop.plist`。
日志位置：`~/Library/Logs/Antigravity File Drop`。

## 实现与安全

- 前端 `client.js` 在捕获阶段观测 `drop` 与 `paste` 事件，结合 `window.electronNative.getPathForFile` 记录本机绝对路径与粘贴/拖放前快照，不拦截、不破坏原生合法媒体与 `@file` 流程。
- 仅在输入框发生可能含本地文件/文件夹的粘贴事件时，通过同源默认执行上下文受限 UUID binding（`__antigravityFileDropRequestV1`）按需向本机 `daemon.mjs` 查询 macOS `NSPasteboard` 中的文件 URL 列表（仅读取 `public.file-url` / `NSFilenamesPboardType`，绝不读取普通剪贴板文本内容，无后台轮询），经 `fs.lstatSync` / `fs.statSync` 校验真实存在后回传前端。
- 当多文件粘贴需要补送被原生漏收的合法媒体文件时，`daemon.mjs` 仅为本次剪贴板解析返回过的合法普通文件签发 15 秒短时效、一次性消费的路径白名单授权（单文件上限 20MB，绝不开放任意本地路径读取），由前端还原为 `File` 对象送入输入框原生多文件上传管线。
- 通过比对前后附件计数、`@file` 胶囊增量及 `Invalid Media` / `upload-limit-modal` 阻断状态，仅对未被原生接收的项利用输入框自身的 Lexical 节点接口原子追加独立段落，自动关闭非阻断的 `Invalid Media` 卡片与 `upload-limit-modal` 弹窗并展示右下角自动消失轻提示。停用时调用 `remove()` 自动清理所有监听器、观察器、定时器、抑制样式、提示浮层与 CDP binding。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 本地文件拖放与粘贴观测、原生文件名清理、非阻断报错自动关闭、右下角轻提示与 Lexical 路径写入 |
| `file-drop.mjs` | 版本校验、本机 Hub 发现、macOS 剪贴板文件 URL 读取、错误匹配/翻译、路径格式化与差分纯函数 |
| `daemon.mjs` | 本机窗口发现、CDP 注入、受限剪贴板查询 binding 与生命周期同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `file-drop.test.mjs` | 纯函数、剪贴板解析与前端拖放/粘贴/自动关闭提示状态机端到端单元测试 |
