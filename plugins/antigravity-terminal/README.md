# Antigravity Terminal

在 Antigravity 桌面版中为本机项目添加一键打开外部终端（默认自动执行 `git status`）的快捷入口，并在 **New Conversation** 页面右上角补齐原生右侧边栏展开按钮。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**。这是本地运行时界面增强，不修改客户端安装包。

## 功能

1. **项目行悬停快捷按钮（`>_`）**：鼠标悬停在左侧项目列表的本机项目行上时，在 `⋮` 左侧显示终端图标，点击直接拉起外部 `Terminal.app`、进入项目根目录并执行 `git status`（非 Git 目录仅 `cd` 不报错），随后停留在交互式登录 `zsh`。
2. **项目菜单项（`Open in Terminal`）**：在项目 `⋮` 下拉菜单及 DOM 右键菜单的 `Reveal in Finder` 下方插入 `Open in Terminal`。纯云端无本机目录的项目自动隐藏该入口。
3. **New Conversation 页面右侧边栏展开按钮**：在新建会话空白页右上角补齐 `Toggle Side Panel` 图标，点击后直接调用客户端原生 `toggleAuxPane` 命令展开侧边栏；侧边栏打开、原生按钮出现后自动隐藏避免重复。

## 使用与安装

无需安装 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

修改源码后再次运行 `install:local` 更新安装副本。

从 Finder 双击仓库根目录中的 [open-antigravity.command](../../open-antigravity.command) 启动客户端。应用更新后如果按钮消失，先退出 Antigravity，再用此启动器打开。

```sh
npm run disable
npm run enable
npm run uninstall:local
```

安装位置：`~/Library/Application Support/Antigravity Terminal`。
自启动服务：`~/Library/LaunchAgents/local.antigravity.project-terminal.plist`。
日志位置：`~/Library/Logs/Antigravity Terminal`。

## 可选配置

默认无需任何配置，直接调用 macOS 自带 `Terminal.app` 并自动执行 `git status`。如需切换终端应用或关闭自动 `git status`，可在安装目录新建 `config.json`（`~/Library/Application Support/Antigravity Terminal/config.json`）：

```json
{
  "terminalApp": "Terminal",
  "runGitStatus": true
}
```

## 实现与安全

- 前端 `client.js` 通过本机调试端口（CDP）挂载按钮和菜单项，沿 React Fiber 链读取与原生 `Reveal in Finder` 同源的本机项目路径，不修改任何客户端文件或配置。
- 点击请求仅在主文档 origin 的受限 CDP binding 上由后台 `daemon.mjs` 接收；后台先通过 `fs.statSync` / `fs.realpathSync` 校验其为真实存在的本机目录，再写入权限为 `0700` 的一次性自清理 `.command` 启动脚本并调用 `/usr/bin/open -a Terminal <script>` 启动，无需 macOS Automation 权限弹窗，也避免路径空格、中文和引号导致的命令注入。
- 临时启动脚本在终端启动的第一行即自动删除自身，并 `exec "${SHELL:-/bin/zsh}" -l` 移交给正常交互式 shell。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 项目悬停 `>_` 按钮、`⋮`/右键菜单 `Open in Terminal`、新会话页侧边栏展开按钮 |
| `terminal.mjs` | 本地目录校验、一次性 `.command` 脚本生成、终端启动与过期脚本清理 |
| `daemon.mjs` | 本机窗口发现、CDP 注入与点击请求转发 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `terminal.test.mjs` | 路径解析、脚本安全转义、Git / 非 Git 执行与启动器单元测试 |
