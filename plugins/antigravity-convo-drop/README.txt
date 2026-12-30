Antigravity Convo Drop 2.1.0

全方位增强侧边栏与全局 @conversation 会话引用：
- 拖拽引用：按住左侧边栏会话拖进输入框即可插入原生 @conversation 胶囊；已选多个时拖其中任意一条自动打包插入全部；拖向对话正文区仍保留原生分屏，拖在侧边栏内保留排序与分组。
- 菜单速开：会话三点/右键菜单提供「新会话并引用」「引用到当前框」「加入待引用」，新建时自动继承目标所属项目。
- 多选暂存篮子：⌘+单击 / ⇧+单击 侧边栏会话无跳转多选，侧边栏底部自动浮现操作条，支持查看、排序、一键「插入当前框」或「新会话并引用」。
- 全局多选搜索面板：按 ⌥⇧R 或点击输入框 + 旁的引用图标，支持全量历史会话模糊搜索、Tab 连选、Enter 插入、⌘+Enter 新会话并引用。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+（已实测 2.39.0、2.43.1）。
客户端升级后，退出 Antigravity，再通过 Antigravity Plus 或 open-antigravity.command 启动。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
