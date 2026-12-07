# Antigravity Plus 桌面启动器（macOS）

将仓库根目录的 [open-antigravity.command](../open-antigravity.command) 包装为一个标准的 macOS 应用（默认 `~/Applications/Antigravity Plus.app`），解决退出客户端后每次都要去项目目录双击 `.command`、还会弹出终端窗口的问题。

## 为什么需要它

- 直接打开原版 `/Applications/Antigravity.app` 时不会传入 `--remote-debugging-port=0 --remote-debugging-address=127.0.0.1`，因此后台插件无法连接客户端。
- Antigravity 自动更新并重启后，同样会丢失这两个参数。
- 修改原版 `.app` 内部会破坏代码签名并在每次升级后被覆盖；使用独立启动器 `.app` 既零侵入，又能原生融入 macOS 聚焦搜索（`⌘ + Space`）与程序坞（Dock）。

## 功能特点

- **Spotlight 秒开**：安装后立即刷新 LaunchServices 与 Spotlight 索引，按 `⌘ + Space` 输入 `Antigravity Plus`（或简写 `agp`）回车即可静默启动，不弹出终端窗口。
- **专属角标图标**：基于原版 Antigravity 图标合成右下角蓝紫 `+` 徽章（严格贴合 macOS 标准圆角轮廓，兼容 macOS 26 渲染不套灰框），在 Spotlight 与 Dock 中一眼区分原版。
- **自动识别运行状态**：
  - 未运行 → 直接以插件模式启动 Antigravity；
  - 已以插件模式运行 → 直接将 Antigravity 窗口唤起到前台；
  - 误开了原版 / 刚自动更新重启掉了插件 → 弹出原生系统提示框，点**「重启并连接插件」**即可优雅退出并带参数重开。
- **安全可逆**：仅管理带有自身受管标识的启动器 `.app`，不会修改原版 Antigravity，也不会误覆盖或误删其他应用。

## 安装与管理命令

从仓库根目录执行：

```sh
# 语法检查与单元测试
npm --prefix launcher run check
npm --prefix launcher test

# 安装（或更新）到 ~/Applications/Antigravity Plus.app
npm --prefix launcher run install:local

# 查看安装状态、Spotlight 索引状态与当前 Antigravity 调试端口状态
npm --prefix launcher run status

# 卸载桌面启动器
npm --prefix launcher run uninstall:local
```

## 可选自定义参数

如需安装到 `/Applications`、自定义名称或直接复用原版无角标图标，可传参给 `launcher/manage.mjs`：

```sh
# 安装到系统 /Applications 目录
node launcher/manage.mjs install --install-dir /Applications

# 自定义显示名称（例如 Antigravity Plugins.app）
node launcher/manage.mjs install --name "Antigravity Plugins"

# 直接复用原版图标，不加右下角 "+" 角标
node launcher/manage.mjs install --plain-icon
```
