Antigravity File Drop 1.0.0

拖入文件兜底插入路径：将本机文件或文件夹拖入 Antigravity 输入框时，如果原生无法接收（如超过 20MB、格式不支持、附件超上限或静默失败），自动保留原生的 Invalid Media 提示，并将加双引号的本机绝对路径独占一行写入输入框。
原生能正常接收的媒体附件和 @file 胶囊完全保持原样，不重复插入；支持混合拖入、多窗格分屏，SSH 远程窗口自动跳过。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
