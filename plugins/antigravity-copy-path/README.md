# Antigravity Copy Path

在 Antigravity 桌面版的项目菜单与会话菜单（含置顶会话）中补充一键复制本机文件夹绝对路径的入口，方便直接贴给其他 Agent、终端或跨会话引用。

当前版本 **1.0.0**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已在 **2.36.0** 实测验证）。这是纯本地运行时界面增强，不修改客户端安装包，也不读写会话数据库。

## 功能

1. **项目 `⋮` / 右键菜单（`Copy Folder Path`）**：紧跟在原生 `Copy Project Name` 下方插入 `Copy Folder Path`，点击复制该项目对应的本机文件夹绝对路径（自动解码空格与中文路径，多文件夹项目按行拼接）；纯云端无本机目录的项目自动隐藏。
2. **会话 `⋮` / 右键菜单一级项（`Copy Folder Path`）**：无论会话位于 `Projects` 列表还是 `Pinned Conversations` 置顶区，只要该会话绑定了本机项目文件夹，都在一级菜单 `Copy >` 正下方直接显示 `Copy Folder Path`，悬停可预览完整绝对路径，一键点击即可复制。
3. **会话 `Copy >` 子菜单项（`Folder Path`）**：同步在原生 `Copy >` 子菜单末尾追加 `Folder Path`，与 `Conversation Name`、`Conversation ID`、`Workspace Name`、`Project Name` 保持完全一致的排版风格。
4. **独立会话智能隐藏**：对于没有绑定本机项目文件夹的独立会话（`outside-of-project` 且无工作区），自动隐藏路径复制项，不产生误导入口。

## 使用与安装

无需安装 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

修改源码后再次运行 `install:local` 更新安装副本。

从 Finder 双击仓库根目录中的 [open-antigravity.command](../../open-antigravity.command) 启动客户端。应用更新后如果插件消失，先退出 Antigravity，再用此启动器打开。

```sh
npm run disable
npm run enable
npm run uninstall:local
```

安装位置：`~/Library/Application Support/Antigravity Copy Path`。
自启动服务：`~/Library/LaunchAgents/local.antigravity.copy-path.plist`。
日志位置：`~/Library/Logs/Antigravity Copy Path`。

## 实现与安全

- 前端 `client.js` 通过本机调试端口（CDP）监听菜单弹出，沿 React Fiber 与客户端 Redux store 读取项目 `folderUris` / `projectResources` 以及会话 `workspaces[].workspaceFolderAbsoluteUri`（为空时按 `trajectoryMetadata.projectId` 回退所属项目目录），将 `file://` URI 解码为规范本机绝对路径。
- 点击后优先调用浏览器原生 `navigator.clipboard.writeText`（失败时自动回退 `execCommand('copy')`），关闭当前菜单并在右下角显示短暂 Toast 确认已复制的路径。
- 插件全程在前端运行，不暴露任何后台 CDP binding，不修改磁盘文件或客户端二进制；停用时调用 `remove()` 自动清理全部注入菜单项、样式与监听器。

## 文件

| 文件 | 作用 |
| --- | --- |
| `client.js` | 项目菜单与会话一级菜单 / `Copy >` 子菜单注入、路径解析、剪贴板复制与轻提示 |
| `copy-path.mjs` | 版本校验、本机 Hub 发现、本地 URI 路径解码与项目/会话路径解析纯函数 |
| `daemon.mjs` | 本机窗口发现、CDP 注入与生命周期同步 |
| `manage.mjs` | 本地安装与 LaunchAgent 服务管理 |
| `copy-path.test.mjs` | 路径解码、状态解析与前端菜单注入/复制端到端单元测试 |
