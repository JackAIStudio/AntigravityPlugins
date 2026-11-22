Antigravity Terminal 1.0.0

左侧项目行悬停：点击终端图标（>_），用 macOS 外部终端打开该项目目录并自动执行 git status。
项目 ⋮ 菜单与右键菜单：点击 Reveal in Finder 下方的 Open in Terminal，同样在外部终端打开并执行 git status。
New Conversation 页面右上角：点击侧边栏分栏图标，直接展开原生右侧边栏（展开后自动交还给原生按钮）。

非 Git 目录仅进入项目目录不报错；执行完 git status 后保持正常交互式 zsh。
纯云端无本机目录的项目自动隐藏终端入口。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall

可选配置：~/Library/Application Support/Antigravity Terminal/config.json
{"terminalApp": "Terminal", "runGitStatus": true}
