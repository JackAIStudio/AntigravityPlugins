Antigravity Audio Player 1.0.0

为 Antigravity 桌面版的右侧栏音频预览（同时兼容原生音频与 Antigravity Media Preview 流式/代理大音频）提供流畅的切换试听与播放控制：
- 三档自动播放策略：总是自动播放（默认，点开或切换音频直接播）/ 仅切歌续播（上一首正在播放时切歌自动续播）/ 手动播放；
- 冷启动与切会话防惊吓保护：重启客户端恢复旧标签或切到历史会话时不会突然出声，仅在主动打开或切换音频时自动播放；
- 全局音频互斥与隐藏自动暂停：同一时间只播放一首音频，收起右侧栏、切到非音频标签或切换会话时立即暂停，杜绝后台叠音；
- 试听增强：跨切换与跨重启记住上次调节的音量与静音状态、一键单曲循环、一键同进度 A/B 对比（切到下一首直接从上一首停下的时间点续播）；
- 右侧栏音频顶栏提供快捷配置按钮与浮层（非音频页面自动隐藏），同时在 Settings -> General 提供原生风格配置卡片。

配置文件保存于本目录的 config.json（仅本机持久保存，重启客户端不丢失）。

适用于 macOS、Node.js 24+ 和 Antigravity App 2.32.0+。
客户端升级后，退出 Antigravity，再双击仓库中的 open-antigravity.command 启动并连接插件。

在本目录运行：
node manage.mjs status
node manage.mjs disable
node manage.mjs enable
node manage.mjs uninstall
