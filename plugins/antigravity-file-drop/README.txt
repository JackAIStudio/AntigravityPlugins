Antigravity File Drop 1.2.0

拖入与 Cmd+C / Cmd+V 粘贴文件兜底插入路径：将本机单文件、多文件或文件夹拖入或粘贴进 Antigravity 输入框时，如果原生无法接收（如超过 20MB、格式不支持、附件超上限、粘贴多文件/文件夹或静默失败），自动将加双引号的本机绝对路径独占一行写入输入框，并无闪烁自动关闭非阻断的原生 Invalid Media 卡片与 Upload exceeds size limit 超限模态弹窗，归还焦点并改为右下角 3 秒自动消失的温和轻提示。
原生能正常接收的媒体附件、@file 胶囊、手动点击上传按钮触发的弹窗以及真正阻断发送的报错卡片与总大小超限弹窗完全保持原样；支持混合拖放与粘贴、多窗格分屏，自动跳过纯文本、截图、Cmd+Shift+V 与 SSH 远程窗口。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
