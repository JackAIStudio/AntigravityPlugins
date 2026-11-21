Antigravity Fork 1.0.4

会话标题旁：点击“复制会话”，复制为独立的新会话。
已结束的回合下方：点击“分叉”，保留到这个回合为止的历史。
新分支顶部：点击“原会话”，返回来源。

手动停止后，已保存的思考正文、用时、工具记录和已生成的回复随历史进入新分支。
会话运行中可直接从前面已结束的历史回合分叉，不中断原会话继续运行；主会话空闲时有后台任务也可分叉或复制。分叉复制聊天历史，工作文件保持当前状态。
新会话不会自动发起模型请求；创建后可正常继续输入。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall

停用会移除运行中的按钮；卸载保留已创建的会话和本机分支来源记录。
连接中断时不会自动重新创建；请先检查会话列表。
