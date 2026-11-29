Antigravity Bookmarks 1.0.0

在 Antigravity 桌面版的左侧对话轮次导航条、悬停预览卡片与回复工具栏中收藏并高亮重要轮次：
- 已收藏圆点变为琥珀金高亮（当前轮带外环），长对话折叠成章节竖条时同步透传金色；
- 支持右键圆点 / Option+左键圆点、悬停预览卡片底部按钮、章节列表行按钮、回复底部工具栏书签按钮四种方式一键切换收藏；
- 当前会话有收藏时，左侧导航条上方显示精巧的书签计数徽标，点击展开本会话收藏清单并一键精准跳转；
- 非输入状态下支持 Option+Shift+↑ / ↓ 在已收藏轮次之间快速切换。

收藏记录保存于本目录的 bookmarks.json（仅本机持久保存，重启客户端不丢失）。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
