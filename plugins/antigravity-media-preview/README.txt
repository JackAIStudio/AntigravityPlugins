Antigravity Media Preview 1.0.0

在 Antigravity 桌面版右侧栏中为超出原生展示体积上限（如 >200MB 大视频、>20MB 大图/大 PDF）或原生不支持格式的本机媒体文件（MOV / MKV / ProRes / HEIC / TIFF / AIFF）提供本机流式 Range 预览与按需兼容代理。

常用命令（在源码目录执行）：
- npm run check
- npm test
- npm run install:local
- npm run status
- npm run clear-cache
- npm run disable
- npm run enable
- npm run uninstall:local

安全说明：
- 本地 HTTP Range 流媒体服务仅绑定 127.0.0.1 随机端口，并通过高熵随机 Token 与回环 Origin 严格鉴权。
- 兼容代理缓存写入 ~/Library/Caches/Antigravity Media Preview，绝不修改原文件。
