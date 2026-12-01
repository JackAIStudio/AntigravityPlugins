Antigravity Video Sound 1.0.1

为 Antigravity 桌面版的右侧栏视频预览（文件与 Artifact 录屏）及聊天内联带控制条视频提供可配置的声音模式：
- 默认有声（unmuted）：打开视频预览时自动取消静音，告别每次手动点解除静音；
- 记住上次状态（remember）：自动记住并沿用你上次在播放器里调节的静音状态与音量；
- 默认静音（muted）：随时一键切回原生默认静音；
- 侧边栏收起或切换会话导致视频不可见时自动静音并暂停，展开后自动恢复，彻底杜绝隐藏视频在后台出声；
- 右侧栏视频顶栏提供快捷切换按钮与浮层（非视频页面自动隐藏），同时在 Settings -> General 提供原生风格配置卡片。

配置文件保存于本目录的 config.json（仅本机持久保存，重启客户端不丢失）。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
