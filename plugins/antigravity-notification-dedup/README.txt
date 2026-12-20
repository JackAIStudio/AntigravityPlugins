Antigravity Notification Dedup 1.0.0

消除 Antigravity 桌面版多开窗口（例如一窗口日常操作、另一窗口由 CUA / Agent 并行驱动）时的重复系统通知与重叠提示音：
- 跨窗口原子去重：同一通知 ID、同一会话（cascadeId）同轮完成事件或相同标题正文的并发通知，所有打开窗口中严格只弹出 1 次；
- 跨窗口聚焦会话智能抑制：当你正在某一个聚焦窗口里查看会话 A 时，其他后台窗口不会再替会话 A 误弹通知；而后台另一窗口中的会话 B 完成时，依然正常弹出 1 次通知；
- 跨窗口提示音防叠音：多窗口同时触发完成/待审批音效时只播放 1 次，告别多重混响；
- 双重保障：默认由本机单进程守护服务零竞态仲裁，守护重连瞬间自动降级至 Web Locks API 跨进程互斥锁兜底，停用后无痕恢复原状。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+（已验证 2.42.0）。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
