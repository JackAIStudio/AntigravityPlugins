# Antigravity Convo Drop

将侧边栏中的任意历史会话直接拖入输入框区域，自动插入原生的 `@conversation` 会话引用胶囊；拖到对话正文区仍然保留原生上下/左右分屏，拖在侧边栏内仍然保留原生排序与分组移动。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0** 实测验证）。这是纯本地运行时界面增强，不修改客户端安装包，也不读写会话数据库。

## 功能

1. **拖拽会话直接生成原生引用**：从左侧边栏按住任意会话行拖到输入框卡片（`.surface-composer-card`）上方，输入框显示「松手引用会话」高亮提示，同时自动隐藏此时的原生分屏预览框；松手后直接在光标处（或末尾）插入与手动 `@conversation` 完全一致的原生引用胶囊，并自动聚焦输入框方便继续输入。
2. **完整标题精确绑定**：优先从客户端 Redux store（`trajectorySummaries`）读取对应 UUID 的完整未截断标题和元信息，彻底避免分叉出多个相近标题会话时按搜索选错的问题。
3. **仅影响输入框区域，零干扰原生操作**：
   - 拖在侧边栏内部：保持原生排序、置顶与分组移动；
   - 拖到对话正文区（输入框之外）：保持原生上下/左右分屏；
   - 悬停进输入框再拖出到正文区：高亮提示立即消失，原生分屏预览无缝恢复；
   - 支持普通对话页、New Conversation 首页以及多窗格分屏下的每个独立输入框。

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

安装位置：`~/Library/Application Support/Antigravity Convo Drop`。
自启动服务：`~/Library/LaunchAgents/local.antigravity.convo-drop.plist`。
日志位置：`~/Library/Logs/Antigravity Convo Drop`。

## 实现与安全

- 前端 `client.js` 通过本机调试端口（CDP）监听窗口的指针拖拽生命周期；仅在检测到原生侧边栏会话拖拽（`[data-sidebar-row-id]` + `[data-testid="pointer-drag-shield"]`）且松手坐标落在可见可编辑的 `.surface-composer-card` 内时介入。
- 松手介入时，在捕获阶段阻止原生 `pointerup` 并向窗口派发 `pointercancel` 干净取消原生分屏拖拽，随后在目标输入框卡片上派发携带原生 `application/context-scope-item-cider` 载荷（Proto3 JSON 格式 `ContextScopeItem`）的合成 `drop` 事件，交由客户端原生拖放管线插入 Lexical 节点。
- 整个插件纯在前端页面运行，不向后台暴露任何 CDP binding，不修改磁盘文件或客户端二进制，停用时调用 `remove()` 自动清理所有监听器和样式节点。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 侧边栏会话拖拽识别、输入框高亮、分屏预览抑制与原生 `drop` 桥接 |
| `convo-drop.mjs` | 版本校验、本机 Hub 发现、Protobuf 时间戳格式化与载荷构造工具 |
| `daemon.mjs` | 本机窗口发现、CDP 注入与生命周期同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `convo-drop.test.mjs` | 纯函数与前端拖拽状态机端到端单元测试 |
