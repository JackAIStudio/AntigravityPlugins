# Antigravity Notification Dedup

解决 Antigravity 桌面版在多开主窗口（例如一个窗口自己使用、另一个窗口由 CUA 或自动化 Agent 并行操作）时，每完成一条消息或请求一次权限就同时在 macOS 右上角弹出多条重复系统通知、并叠加播放多遍提示音的问题。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.42.0** 实测验证）。纯本地运行时增强，不修改 `app.asar`，不破坏客户端签名。

## 功能

1. **跨窗口系统通知原子去重（N 个窗口 → 严格 1 条通知）**：
   - Antigravity 原生由每个打开的窗口前端各自订阅全局会话完成流并独立调用 `nativeNotifications.send`（主进程每次生成全新随机 UUID，macOS 无法合并）；
   - 本插件在守护进程内通过单线程两阶段同步抢锁，对同一通知 `id`、同一 `cascadeId` 短窗口完成事件及相同 `title + body` 原子去重，无论同时开几个窗口，同一事件**只弹 1 次**。
2. **跨窗口聚焦会话智能防打扰**：
   - 原生逻辑仅检查当前单个窗口自身焦点：当你在**窗口 A** 正盯着会话 `X` 对话时，挂在后台的**窗口 B、窗口 C** 因自身未聚焦仍会替会话 `X` 弹出通知；
   - 本插件实时核验全部已打开窗口的真实焦点与当前路由：
     - 若任意聚焦窗口正在查看会话 `X` → 自动抑制其他后台窗口替会话 `X` 误弹通知与误播音效；
     - 若你在窗口 A 查看会话 `X`，而后台 CUA 驱动的窗口 B 完成了**另一个会话 `Y`** → 正常放行且**仅弹出 1 次**会话 `Y` 的通知。
3. **多窗口提示音防叠音**：
   - 同步接管 `notificationService.playSound`，消除多窗口同时 `new Audio().play()` 造成的多重音量叠加。
4. **Web Locks 离线兜底与无痕卸载**：
   - 若后台守护进程恰逢重启瞬间未响应，前端自动无缝降级至 Chromium `navigator.locks` + `localStorage` 跨渲染进程互斥锁；
   - 运行 `npm run disable` 或 `uninstall:local` 即刻还原原生 `notificationService` 方法，无需重启客户端。

## 使用与安装

无需安装任何第三方 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

停用、恢复与卸载：

```sh
npm run disable
npm run enable
npm run uninstall:local
```

- 安装位置：`~/Library/Application Support/Antigravity Notification Dedup`
- 运行统计：`~/Library/Application Support/Antigravity Notification Dedup/stats.json`（仅记录窗口数与放行/拦截计数，不记录任何对话内容）
- 自启动服务：`~/Library/LaunchAgents/local.antigravity.notification-dedup.plist`
- 日志位置：`~/Library/Logs/Antigravity Notification Dedup`

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | React 顶层 `notificationService` 无侵入包装、窗口焦点/会话路由同步与 Web Locks 兜底 |
| `notification-dedup.mjs` | 版本检查、会话 ID 提取、多维通知指纹构建与零竞态仲裁器 `NotificationDedupArbiter` |
| `daemon.mjs` | 本机多窗口自动发现、CDP 注入、单线程两阶段抢锁与跨窗口实时焦点核验 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务生命周期管理（`status` 展示实时拦截统计） |
| `notification-dedup.test.mjs` | 多窗口毫秒级并发去重、聚焦会话跨窗口抑制与音效防抖单元测试 |
