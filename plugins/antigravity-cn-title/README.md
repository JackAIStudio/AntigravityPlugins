# Antigravity CN Title

自动将 Antigravity 左侧边栏默认生成的英文会话标题概括为**简体中文（保留高辨识度专业英文术语）**，并随多轮对话进度智能演进标题；同时提供顶栏一键刷新、侧边栏菜单手动更新、单会话防覆写锁定以及 `Settings -> General` 原生配置面板。

当前版本 **1.0.1**，面向 macOS、Node.js 24+ 和 Antigravity App **2.32.0+**（已验证 **2.37.0**、**2.43.1**，兼容 `2.42+` 分区设置页）。纯 Node.js 标准库零依赖实现，不修改客户端安装包。

## 核心功能

1. **后台静默感应与自动中文化（零打扰对话流）**：
   - Daemon 只读监听 `~/.gemini/antigravity/conversation_summaries.db`，捕捉普通主会话从 `RUNNING -> IDLE` 的完成瞬间，通过本机 `conversations/<id>.db` 仅抽取「用户提问 + Agent 最终答复」（跳过工具调用日志）进行精准概括；
   - **首轮自动中文化**：新会话第一轮结束且系统标题为英文时，等待 2.5 秒原生落定窗口后自动替换为简体中文标题，并附带 20 秒首轮防原生延迟覆写保护；
   - **随进度动态更新**：处于 `自动 + 随进度` 模式时，每新增 N 轮（默认每 3 轮，可配置）且会话回到空闲时，结合「旧标题 + 开篇目标 + 中间脉络 + 最新进展」评估——仅当主题或阶段发生实质推进时才演进标题，不无意义乱跳；
   - **启动基线保护**：首次启动绝不批量乱改历史旧会话的标题。
2. **尊重手动重命名（自动锁定）**：
   - 插件记录自己写入的标题；一旦检测到你在侧边栏手动改过某条会话的名字，立即自动锁定该会话，后续不再自动覆盖（你随时可手动解锁或点一键刷新）。
3. **双手动入口（随时按最新进度刷新 & 一键翻新历史英文会话）**：
   - **顶栏当前会话按钮**：在会话顶栏 `More actions` 旁插入克制的 `中文标题` 按钮，点击立即按当前全量进度重新概括，锁定会话附带琥珀色圆点提示；
   - **侧边栏会话 `⋮` / 右键菜单**（含置顶会话 `Pinned Conversations`）：紧跟在原生 `Rename` 下方注入 **`更新中文标题`** 与 **`锁定/解锁自动命名`**，任何历史英文会话都能随手点一下改好。
4. **`Settings -> General` 原生持久化设置卡片**：
   - 打开 Antigravity 设置（`⌘,`）→ **`General`**，自动挂载「中文会话标题」卡片：
     - **自动更新策略**：`自动 + 随进度`（默认） / `仅首轮中文化` / `仅手动`；
     - **概括重心**：`最新焦点`（默认，以最新一轮提问与回复为核心，跨话题直接切题，前置历史仅用于指代消歧） / `全篇主线`（兼顾开篇目标到最新进度）；
     - **概括模型**：默认 **`gemini-4-hydrogen`**，内置 `Gemini 4 Hydrogen`、`Gemini Pro`、`3.8 Flash`、`3.5 Flash-Lite` 快捷切换，并支持自定义任意 Gemini API 模型 ID；
     - **思考深度**：完整开放 `Low`（默认，约 6 秒）/ `Medium`（约 14 秒）/ `High` / `Extra High`（`extra_high`，约 20 秒）；
     - **进度更新频率**：`每 1 轮` / `每 2 轮` / `每 3 轮`（默认） / `每 5 轮` / `每 8 轮`；
     - **Gemini API Key（macOS 钥匙串）**：显示掩码状态（绝不回传明文至页面），支持直接写入 macOS 登录钥匙串与一键「测试连接」。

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

- 安装位置：`~/Library/Application Support/Antigravity CN Title`
- 配置文件：`~/Library/Application Support/Antigravity CN Title/config.json`（权限 `0600`）
- 会话跟踪：`~/Library/Application Support/Antigravity CN Title/state.json`（权限 `0600`）
- 自启动服务：`~/Library/LaunchAgents/local.antigravity.cn-title.plist`
- 日志位置：`~/Library/Logs/Antigravity CN Title`
- API 密钥存储：macOS 登录钥匙串（服务名 `antigravity-gemini-api`，账户 `jkgiftkey`，亦支持回退环境变量 `GEMINI_API_KEY`）

## 隐私与安全说明

- **外部网络请求说明**：本插件需要调用 **Google 官方 Gemini API**（`https://generativelanguage.googleapis.com/v1beta/models/...`）来概括标题；仅发送当前待概括会话的精简对话文本至你个人配置的 Gemini API Key，不包含任何第三方上报或遥测埋点。
- **密钥隔离**：API Key 加密存放在本机 macOS 钥匙串中，绝不写入仓库、`config.json`、日志或浏览器页面存储；CDP 请求桥接严格校验主文档 origin 与 UUID 令牌。
- **洁净卸载**：停用或卸载时调用 `remove()` 自动清理全部顶栏按钮、菜单项、设置卡片、样式与监听器。

## 文件

| 文件 | 作用 |
| --- | --- |
| `proto.mjs` | 零依赖 Protobuf 解析器，提取用户提问与助手可见回复正文 |
| `store.mjs` | 版本校验、Hub 发现、原子持久化配置与会话锁定存储、macOS 钥匙串封装 |
| `transcript.mjs` | 只读 SQLite 会话摘要/历史读取器与多轮智能裁剪 |
| `gemini.mjs` | 中英文标题检测、Prompt 构建、Gemini REST API 调用（含思考深度兼容回退）与连通性测试 |
| `engine.mjs` | 自动进度感应、启动基线保护、首轮防竞态、用户改名自动锁定与本地 `UpdateConversationAnnotations` 写回 |
| `daemon.mjs` | 后台常驻进程、CDP 多窗口注入、受限 binding 双向同步与定时轮询 |
| `client.js` | 顶栏按钮、侧边栏菜单注入、`Settings -> General` 配置卡片与右下角轻提示 |
| `manage.mjs` | 本地安装与 LaunchAgent 自启动服务管理 |
| `cn-title.test.mjs` | 全链路单元测试（Protobuf、裁剪、API 解析、存储、调度状态机与前端 DOM 注入） |
