# Antigravity File Drop

为拖入 Antigravity 输入框的本机文件与文件夹提供路径兜底：当原生无法接收（例如视频/文件超过 20MB、PDF/Office 超过 10MB、格式不支持、附件超限、文件夹不允许附加或视频解码静默失败）时，**完整保留原生提示与原生行为**，自动将无法接收文件的原始本机绝对路径加上双引号，独占一行写入输入框。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0** 实测验证）。这是纯本地运行时界面增强，不修改客户端安装包，也不篡改原生拖放与报错流程。

## 功能

1. **纯兜底、零侵入原生**：
   - 原生能正常接收的文件（例如 20MB 以内的图片/音视频、10MB 以内的 PDF、能转为原生 `@file` 胶囊的代码/文档）完全走原生管线，插件不重复插入路径；
   - 原生弹出 `Invalid Media` 报错卡片时保持原样，不自动关闭或改写客户端提示。
2. **加引号、独占一行的路径排版**：
   - 无法接收的文件自动格式化为 `"/abs/path/to/file.mov"`（若路径本身含双引号而无单引号，则改用单引号包裹）；
   - **空输入框**：从第一行写入路径并在末尾预留一个空行，光标落在新行方便直接打字；若紧接着连续拖入第二个大文件，自动复用末尾空行不留多余间隔；
   - **已有内容（文字或 `@` 胶囊）**：在内容末尾另起新行追加路径（若末尾本身已是空行则直接复用），光标停在末尾方便直接发送。
3. **支持混合拖入、多文件与静默失败**：
   - 一次拖入「小图 + 大视频」时，小图继续走原生媒体附件，仅对被拒的大视频追加路径；
   - 同时覆盖异步解码静默失败（如不兼容编码视频）、总大小超 20MB 阻断、附件数量超上限与不允许附加的文件夹；
   - 仅在本地窗口（具备 `window.electronNative.getPathForFile` 且当前会话支持本地路径）启用，SSH 远程窗口自动跳过，不干扰侧边栏会话拖拽（`antigravity-convo-drop`）。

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

- 前端 `client.js` 在捕获阶段只读记录拖入文件的本机绝对路径（通过客户端原生 `window.electronNative.getPathForFile`）以及目标输入框的拖放前状态快照（媒体附件、Lexical `@mention` 与 `Invalid Media` 错误），不拦截、不篡改原生 `drop` 事件。
- 通过比对拖放前后的附件计数、`@file` 胶囊增量及 `Invalid Media` 阻断状态，仅对未被原生有效接收的文件，利用输入框自身的 Lexical 节点接口原子追加独立段落（并在极端情况下降级为纯文本粘贴），即使窗口未聚焦也可稳定写入。
- 整个插件纯在前端页面运行，不向后台暴露任何 CDP binding，不修改磁盘文件或客户端二进制，停用时调用 `remove()` 自动清理所有监听器、观察器与定时器。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 本地文件拖放观测、状态差分、原生 Lexical 路径写入与生命周期清理 |
| `file-drop.mjs` | 版本校验、本机 Hub 发现、路径引号格式化、超限预判与接受状态差分纯函数 |
| `daemon.mjs` | 本机窗口发现、CDP 注入与生命周期同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `file-drop.test.mjs` | 纯函数与前端拖放状态机/Lexical 写入端到端单元测试 |
