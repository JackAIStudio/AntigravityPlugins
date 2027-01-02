# Antigravity Audio Player

解决 Antigravity 桌面版右侧栏音频预览每次打开或切换文件都停在 `0:00` 需要重新手动点击播放的问题，为音频试听与多版本对比（如 BGM 赛马、配音盲测）提供流畅可控的自动播放、音量记忆、单曲循环、同进度 A/B 对比与防后台漏音保护。

当前版本 **1.0.1**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已验证 **2.38.0**、**2.43.1**，兼容 `2.42+` 分区设置页）。这是纯本地运行时界面增强，不修改客户端安装包。

## 功能

1. **三档自动播放策略**（默认启用 **总是自动播放**）：
   - **总是自动播放（`always`）**：在当前会话内点开聊天音频链接、切换右侧栏标签页或连续切歌时，自动开始播放，不再每次去点播放键。
   - **仅切歌续播（`follow`）**：仅当上一首音频正在播放时，切到下一首自动续播；如果你已手动暂停，再切别的音频则保持安静。
   - **手动播放（`off`）**：一键恢复 Antigravity 原生手动播放行为。
2. **防惊吓与生命周期保护**：
   - **冷启动 / 切会话绝不突然放音**：重启客户端恢复上次停留的音频标签，或切回历史会话时自动保持静音待命；仅在当前会话内用户主动点开或切换音频时触发自动播放。
   - **多音频全局互斥**：任意受管音频开播时，自动暂停其它正在播放的音频（包括右侧栏与聊天内联带控制条音频），杜绝叠音。
   - **侧边栏收起 / 切标签 / 切会话自动暂停**：实时检测祖先容器可见性与路由变化，收起右侧栏、切到非音频标签或切换会话瞬间自动暂停音频，杜绝保活 DOM 后台放音；收起再展开同一首音频时保持暂停不打扰。
   - **聊天内联音频不误触自动播**：对聊天正文中的内联音频绝不自动播放，仅提供互斥与音量记忆，避免历史对话多条音频同时发声。
3. **音频试听与赛马对比增强**：
   - **记住音量与静音（默认开启）**：自动记录并沿用上次在播放器中调节的音量百分比与静音状态，跨切歌、跨重启持久生效，告别每首默认 100% 炸耳。
   - **同进度 A/B 对比（`syncTime`）**：顶栏一键开启后，从音频 A 切到音频 B 时自动跳到 A 切走前的时间点无缝续播（超出 B 时长则安全回退从 `0:00` 开始），适合多版本 BGM/混音同段落盲测。
   - **单曲循环（`loop`）**：一键循环播放当前音频，方便反复听细节。
4. **原生 `<20MB` 与 `antigravity-media-preview` 大音频全覆盖**：
   - 自动识别右侧栏原生 `<audio controls>` 预览以及 [antigravity-media-preview](../antigravity-media-preview/README.md) 渲染的超 20MB 流式大音频 / AAC 兼容代理音频，无需额外配置。
5. **双入口原生配置，跨重启持久化**：
   - **右侧栏顶栏快捷按钮**：右侧栏正在预览音频时，顶栏工具区自动出现与原生一致的耳机图标按钮，点击展开浮层一键切换自动播放策略、开启/关闭同进度 A/B 对比、单曲循环、记住音量，或直接暂停/播放当前音频；切到非音频页面自动隐藏。
   - **原生设置页配置卡片**：打开 Antigravity 设置（`⌘,`）→ **`General`**，自动挂载原生风格「音频预览播放」卡片（紧接在 `Video Sound` 卡片下方），支持全部配置与音量重置。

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

安装位置：`~/Library/Application Support/Antigravity Audio Player`。
配置文件：`~/Library/Application Support/Antigravity Audio Player/config.json`（权限 `0600`）。
自启动服务：`~/Library/LaunchAgents/local.antigravity.audio-player.plist`。
日志位置：`~/Library/Logs/Antigravity Audio Player`。

## 实现与安全

- **跨重启持久化**：通过限于本机主文档 origin 的受限 CDP binding（一次性 UUID 握手）将全部配置原子写入 `config.json`（临时文件 + `rename`），跨重启与多窗口实时同步不丢失。
- **自动播放兼容**：遵循浏览器媒体播放策略，若冷启动后首次触发 `NotAllowedError`，友好弹出轻提示且不静默卡死；对瞬态 `AbortError` 自动在 `canplay` 阶段温和重试。
- **洁净卸载**：停用或卸载时调用 `remove()` 彻底移除所有事件监听、顶栏按钮、浮层、设置卡片、样式与 CDP binding，不留残留。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 音频识别、三档自动播放与防惊吓状态机、同进度 A/B 对比、单曲循环、音量记忆、互斥与隐藏暂停、顶栏浮层与 `Settings -> General` 设置卡片 |
| `audio-player.mjs` | 版本校验、本机 Hub 发现、配置规范化与原子持久化 `AudioPlayerStore` |
| `daemon.mjs` | 本机窗口发现、CDP 注入、受限 binding 双向同步与多窗口广播 |
| `manage.mjs` | macOS LaunchAgent 本地安装与状态查看 |
| `audio-player.test.mjs` | 配置持久化与前端全场景（自动播放、切歌续播、冷启动/切会话防惊吓、同进度对比、单曲循环、互斥、隐藏暂停、`media-preview` 联动与设置页）端到端单元测试 |
