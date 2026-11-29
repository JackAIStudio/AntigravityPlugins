# Antigravity Bookmarks

在 Antigravity 桌面版的左侧对话轮次导航条、悬停预览卡片与回复正文工具栏中，为重要轮次提供一键收藏、琥珀金高亮标记与快速回顾跳转。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0** 实测验证）。这是本地运行时界面增强，不修改客户端安装包，也不读写客户端原生会话数据库。

## 功能

1. **左侧导航条琥珀金高亮**：
   - 已收藏轮次的导航圆点变为醒目的琥珀金并略微放大，在成列灰点中一眼可辨；
   - 滚动停留在已收藏轮次时，显示金色实心 + 双圈外环；
   - 超长会话自动折叠成章节短竖条（`chapters` 模式）时，包含收藏轮次的章节竖条同步亮起琥珀金，章节悬停清单中对应行高亮并带书签图标；
   - 正文中对应轮次的用户消息气泡左侧附带柔和琥珀金边线，滚屏扫读不易错过。
2. **四种顺手收藏入口**：
   - **回复工具栏按钮**：每条回复底部的操作栏中新增轻量书签图标按钮（与 `Copy` / `分叉` 同排），看完回复顺手点亮；
   - **悬停预览卡片**：鼠标悬停左侧圆点弹出预览卡时，卡片底部提供「收藏这一轮 / 已收藏」切换栏（不遮挡预览正文，也不误触发跳转）；
   - **圆点快捷切换**：**右键点击**任意左侧圆点（或按住 **`Option + 左键`**）直接秒切收藏状态，保留原生左键点击跳转；
   - **章节列表行**：长对话展开章节预览卡时，每行右侧提供独立的书签切换按钮。
3. **本会话收藏清单与快捷跳转**：
   - 当前会话至少有 1 条收藏时，左侧导航条正上方出现精巧的书签计数徽标（无收藏时完全隐藏，零视觉打扰）；
   - 点击徽标弹出「本会话收藏」浮层，列出各收藏轮次的编号、提问摘要与时间，点击条目调用原生导航精准跳转（长对话未加载的历史轮次也会由客户端自动拉取并定位）；
   - 非输入状态下支持 **`Option + Shift + ↑ / ↓`** 在本会话已收藏的轮次之间循环跳转。

## 使用与安装

无需安装 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

修改源码后再次运行 `install:local` 更新安装副本。

从 Finder 双击仓库根目录中的 [open-antigravity.command](../../open-antigravity.command) 启动客户端。应用更新后如果收藏高亮消失，先退出 Antigravity，再用此启动器打开。

```sh
npm run disable
npm run enable
npm run uninstall:local
```

安装位置：`~/Library/Application Support/Antigravity Bookmarks`。
收藏数据：`~/Library/Application Support/Antigravity Bookmarks/bookmarks.json`（权限 `0600`）。
自启动服务：`~/Library/LaunchAgents/local.antigravity.bookmarks.plist`。
日志位置：`~/Library/Logs/Antigravity Bookmarks`。

## 实现与安全

- **稳定定位**：每条收藏以 `(conversationId, startStepIndex)` 为唯一键（直接读取客户端原生 `conversation-navigator` Context 与 `sections` 映射的 `startStepIndex`，不依赖 DOM 顺序或当前加载条数），长对话虚拟滚动、多窗格分屏及章节折叠下均准确对齐。
- **跨重启持久化**：由于 Antigravity 本地服务端口每次重启会变化，浏览器 `localStorage` 会随端口隔离丢失；本插件通过限于本机主文档 origin 的 CDP binding 将收藏变更原子写入 `bookmarks.json`（临时文件 + `rename`），重启、升级与多窗口实时同步不丢失。
- **隐私与洁净卸载**：日志不记录提示词或摘要内容；不修改客户端安装包和原生 SQLite 数据库；停用时调用 `remove()` 自动清理全部注入节点、样式与属性标记。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 导航圆点与章节高亮、四入口收藏交互、收藏清单浮层与快捷键 |
| `bookmarks.mjs` | 版本校验、本机 Hub 发现、收藏规范化与原子持久化 `BookmarkStore` |
| `daemon.mjs` | 本机窗口发现、CDP 注入、受限 binding 处理与多窗口实时同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `bookmarks.test.mjs` | 持久化存储与前端 DOM/Fiber 全流程单元测试 |
