# Antigravity Video Sound

解决 Antigravity 桌面版右侧栏视频预览（文件预览与 Artifact 录屏）以及聊天内联视频每次打开都被强制静音的问题，提供可配置的三档声音策略，支持在右侧栏顶栏快捷切换与 `Settings -> General` 持久化配置。

当前版本 **1.0.2**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已验证 **2.36.0**、**2.43.1**，兼容 `2.42+` 分区设置页）。这是纯本地运行时界面增强，不修改客户端安装包。

## 功能

1. **三档可配置声音模式**（默认启用 **默认有声**）：
   - **默认有声（`unmuted`）**：打开视频预览时自动取消静音，不再每次手动点喇叭。
   - **记住上次状态（`remember`）**：自动记录并沿用你上次在视频播放器中调节的静音开关与音量百分比（同一 `<video>` 连续切换不同视频文件或重启客户端均持续生效）。
   - **默认静音（`muted`）**：恢复 Antigravity 原生默认静音行为（适合会议或公共场合临时切换）。
2. **双入口无缝配置，实时同步**：
   - **右侧栏顶栏快捷按钮**：当右侧栏正在预览视频时，顶栏右侧工具区（`Refresh` / `Toggle sidebar` 旁）自动出现与原生一致的喇叭图标按钮，点击展开浮层一键切换三档模式或快捷静音当前视频；切回代码/文档标签页时按钮自动隐藏，零视觉打扰。
   - **原生设置页配置卡片**：打开 Antigravity 设置（`⌘,`）→ **`General`**，自动挂载原生风格「视频预览声音」卡片，提供三段式模式切换与已记住音量状态重置。
3. **精准覆盖，零误伤**：
   - 覆盖右侧栏 **File Viewer** 视频预览、右侧栏 **Artifact / Browser Recording** 视频预览，以及聊天正文中带控制条的内联视频；
   - 自动排除链接卡片缩略图封面、不可交互的视频封面与公告/功能介绍无声动画，不干扰原生全屏媒体弹窗播放器；
   - 当前视频播放期间，若用户手动点击播放器静音或拖动音量条，绝不反向覆盖用户操作；
   - **侧边栏收起 / 切换会话自动消音暂停**：Antigravity 收起右侧栏或切换会话时可能会以 `width: 0px / visibility: hidden` 将右侧栏 `<video>` 保活在 DOM 中，本插件会实时检测祖先容器可见性，收起或隐藏瞬间自动静音并暂停视频（不污染记住的音量状态），展开右侧栏后再按原状态或当前策略恢复。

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

安装位置：`~/Library/Application Support/Antigravity Video Sound`。
配置文件：`~/Library/Application Support/Antigravity Video Sound/config.json`（权限 `0600`）。
自启动服务：`~/Library/LaunchAgents/local.antigravity.video-sound.plist`。
日志位置：`~/Library/Logs/Antigravity Video Sound`。

## 实现与安全

- **跨重启持久化**：由于 Antigravity 本地服务端口每次重启会变化，浏览器 `localStorage` 会随端口隔离丢失；本插件通过限于本机主文档 origin 的受限 CDP binding 将声音模式与记住的音量原子写入 `config.json`（临时文件 + `rename`），跨重启与多窗口实时同步不丢失。
- **自动播放兼容**：右侧栏视频默认带 `autoPlay` 属性；取消静音后若窗口已由用户点击激活则直接无缝有声播放，若极少数冷启动场景触发浏览器 `NotAllowedError`，保持未静音状态并弹出轻量提示，点击视频即可直接有声播放。
- **洁净卸载**：停用或卸载时调用 `remove()` 自动清理全部事件监听、顶栏按钮、浮层、设置卡片、样式与 CDP binding，不留残留。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 视频识别、声音策略执行、右侧栏顶栏快捷浮层与 `Settings -> General` 配置卡片 |
| `video-sound.mjs` | 版本校验、本机 Hub 发现、配置规范化与原子持久化 `VideoSoundStore` |
| `daemon.mjs` | 本机窗口发现、CDP 注入、受限 binding 双向同步与多窗口广播 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理（`status` 显示当前声音配置） |
| `video-sound.test.mjs` | 持久化配置存储与前端 DOM/视频行为端到端单元测试 |
