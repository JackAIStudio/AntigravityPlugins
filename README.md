# AntigravityPlugins（Antigravity 插件集合）

> Zero-dependency Node.js plugins and UI enhancements for Antigravity on macOS — install only what you need, no `npm install` required.

集中维护开源的 Antigravity 客户端插件与日常效率增强工具。整个集合使用一个 Git 仓库，每个插件在 `plugins/` 下拥有独立目录，单独安装、测试、启停与卸载，互不捆绑。

这里的“插件”也包含运行时界面补丁，并不表示全部采用 Antigravity 官方插件接口。

## 环境要求与快速开始

- **平台**：macOS（已验证 Antigravity App `2.32.0` – `2.39.0`，各插件适配版本见下表）
- **运行环境**：Node.js `>= 24.0.0`（全部插件仅使用 Node.js 标准库，**无需运行 `npm install`**）

```sh
# 1. 克隆仓库
git clone https://github.com/JackAIStudio/AntigravityPlugins.git
cd AntigravityPlugins

# 2. 安装原生桌面启动器（推荐：生成 ~/Applications/Antigravity Plus.app，支持 ⌘ + Space 秒开与拖入 Dock）
npm --prefix launcher run install:local

# 3. 按需单独安装你需要的插件（示例）
npm --prefix plugins/antigravity-file-drop run install:local
```

安装完成后，以后直接按 **`⌘ + Space`** 输入 **`Antigravity Plus`** 回车即可静默带插件启动（不会弹出终端窗口，也可拖到 Dock 当主力入口；若检测到原版或自动更新后重启掉了插件，会弹窗提示一键优雅重启并重连插件，详情见 [launcher/README.md](launcher/README.md)）。

如果不想生成 `.app` 启动器，也可以继续在 Finder 双击仓库根目录的 [open-antigravity.command](open-antigravity.command) 打开客户端（首次如无执行权限可先运行 `chmod +x open-antigravity.command`）。它仅为当前 Antigravity 进程开启仅本机 `127.0.0.1` 可用的调试连接。

> 每个插件都内置完整的本机生命周期命令：`check`、`test`、`install:local`、`status`、`disable`、`enable`、`uninstall:local`。

## 目录结构

```text
AntigravityPlugins/
├── LICENSE
├── README.md
├── .gitignore
├── open-antigravity.command
├── launcher/                    # 原生 macOS 桌面启动器（生成 ~/Applications/Antigravity Plus.app，支持 ⌘+Space 秒开）
└── plugins/
    ├── antigravity-metrics/
        ├── README.md
        ├── package.json
        ├── client.js
        ├── daemon.mjs
        ├── proto.mjs
        ├── metrics.mjs
        ├── tasks.mjs
        ├── quotas.mjs
        ├── manage.mjs
        ├── metrics.test.mjs
        ├── tasks.test.mjs
        ├── quotas.test.mjs
        └── README.txt
    ├── antigravity-fork/          # 独立安装的会话复制与分叉插件
    ├── antigravity-terminal/      # 独立安装的项目外部终端与新会话侧边栏快捷入口
    ├── antigravity-convo-order/   # 项目内会话与独立会话的手动排序
    ├── antigravity-convo-drop/    # 独立安装的会话拖拽引用、菜单一键新会话并引用、⌘/⇧多选暂存栏与全局 ⌥⇧R 多选搜索面板插件
    ├── antigravity-copy-path/     # 独立安装的项目与会话文件夹绝对路径复制插件
    ├── antigravity-bookmarks/     # 独立安装的对话轮次收藏、导航条琥珀金高亮与快速回顾跳转插件
    ├── antigravity-file-drop/     # 独立安装的拖入或 Cmd+C/V 粘贴文件失败时自动插入带引号绝对路径兜底插件
    ├── antigravity-reveal-finder/ # 独立安装的本机文件/文件夹右键 Reveal in Finder、Open 与 Copy Path 插件
    ├── antigravity-video-sound/   # 独立安装的右侧栏与内联视频默认声音配置插件（默认有声 / 记住上次 / 默认静音）
    ├── antigravity-audio-player/  # 独立安装的右侧栏音频预览自动播放、记住音量、单曲循环与同进度 A/B 对比插件
    ├── antigravity-media-preview/ # 独立安装的超 20MB 与原生不支持格式大媒体流式预览插件（视频 / MOV / 音频 / 大图 / PDF）
    ├── antigravity-cn-title/      # 独立安装的自动简体中文会话标题概括与随进度更新插件（Gemini API + macOS 钥匙串）
    └── antigravity-notification-dedup/ # 独立安装的多开窗口重复系统通知与提示音原子去重及聚焦会话防误弹插件
```

## 当前插件

| 插件 | 作用 | 平台 | 版本 |
| --- | --- | --- | --- |
| [antigravity-metrics](plugins/antigravity-metrics/README.md) | 在输入框底部显示上下文（基于模型实测输入并支持发送中预估）、缓存命中率、Agent 会话工作时长、生成均速（含跨会话参考与短样本过渡）、账户额度与后台任务状态 | macOS，已验证 Antigravity App 2.32.2、2.33.0、2.38.0 | 1.7.1 |
| [antigravity-fork](plugins/antigravity-fork/README.md) | 复制为新会话、从完整或已停止的回合分叉（含运行中分叉历史回合），并返回原会话 | macOS，Antigravity App 2.32.0+ | 1.0.4 |
| [antigravity-terminal](plugins/antigravity-terminal/README.md) | 项目悬停与 `⋮` 菜单一键打开外部终端并自动执行 `git status`，同时在 New Conversation 页面补齐右侧边栏展开按钮 | macOS，Antigravity App 2.32.0+ | 1.0.0 |
| [antigravity-convo-drop](plugins/antigravity-convo-drop/README.md) | 全方位增强 `@conversation` 会话引用：单/多会话打包拖拽入框（含 2.43+ New Chat 整区落点与脱轨兜底）、三点/右键菜单一键「新会话并引用」（自动继承项目）、`⌘`/`⇧` 多选暂存篮子底部栏与全局 `⌥⇧R` 多选搜索面板 | macOS，Antigravity App 2.32.0+（已验证 2.39.0、2.43.1） | 2.1.0 |
| [antigravity-convo-order](plugins/antigravity-convo-order/README.md) | 在侧栏 `Conversations` 与 `Projects` 标题栏右侧（`+` 左边）提供独立一键排序按钮，分别切换手动排序与最近更新并支持原生级拖放与折叠区旧会话提权 | macOS，Antigravity App 2.38.0+（已验证 2.41.1） | 2.0.1 |
| [antigravity-copy-path](plugins/antigravity-copy-path/README.md) | 在项目 `⋮` 菜单以及会话 `⋮` / 右键菜单（含置顶会话）的一级菜单与 `Copy >` 子菜单中一键复制本机文件夹绝对路径 | macOS，Antigravity App 2.32.0+（已验证 2.36.0） | 1.0.0 |
| [antigravity-bookmarks](plugins/antigravity-bookmarks/README.md) | 在左侧对话轮次导航条、悬停预览卡与回复工具栏中收藏并琥珀金高亮重要轮次，附带本会话收藏清单与 `⌥⇧↑/↓` 快捷跳转 | macOS，Antigravity App 2.32.0+（已验证 2.36.0） | 1.0.0 |
| [antigravity-file-drop](plugins/antigravity-file-drop/README.md) | 拖入或 `Cmd+C / Cmd+V` 粘贴单/多文件与文件夹被原生拒收时，自动写入加引号本机绝对路径，并无闪烁自动收起非阻断原生 `Invalid Media` 卡片与 `Upload exceeds size limit` 超限弹窗，归还焦点并改为右下角 3 秒轻提示 | macOS，Antigravity App 2.32.0+（已验证 2.36.0、2.42.0） | 1.2.0 |
| [antigravity-reveal-finder](plugins/antigravity-reveal-finder/README.md) | 为聊天链接、媒体附件、路径面包屑、右侧文件树与变更列表中的本机文件/文件夹补齐原生右键菜单（`Reveal in Finder`、`Open`、`Copy Path`） | macOS，Antigravity App 2.32.0+（已验证 2.36.0） | 1.0.0 |
| [antigravity-video-sound](plugins/antigravity-video-sound/README.md) | 为右侧栏视频预览与聊天内联带控制条视频提供可配置的声音模式（默认有声 / 记住上次静音与音量 / 默认静音），侧边栏收起或切会话自动消音暂停，支持顶栏快捷切换与 `Settings -> General` 持久配置 | macOS，Antigravity App 2.32.0+（已验证 2.36.0） | 1.0.1 |
| [antigravity-audio-player](plugins/antigravity-audio-player/README.md) | 为右侧栏音频预览（原生音频与 `antigravity-media-preview` 流式大音频）提供切换自动播放（总是自动播放 / 仅切歌续播 / 手动）、记住音量、单曲循环、同进度 A/B 对比、全局互斥与收起/切会话防漏音自动暂停，支持顶栏快捷浮层与 `Settings -> General` 持久配置 | macOS，Antigravity App 2.32.0+（已验证 2.38.0） | 1.0.0 |
| [antigravity-media-preview](plugins/antigravity-media-preview/README.md) | 突破右侧栏 `File Viewer` 的 20MB 展示上限与格式白名单限制，通过本机 `127.0.0.1` HTTP Range 流式播放大视频（含达芬奇 `.mov` HEVC/PCM 秒开）、大音频、超大图（含缩放平移与 HEIC/TIFF）及大 PDF，支持按需兼容代理缓存并与 `antigravity-video-sound` 无缝联动 | macOS，Antigravity App 2.32.0+（已验证 2.37.0） | 1.0.0 |
| [antigravity-cn-title](plugins/antigravity-cn-title/README.md) | 自动将左侧边栏默认英文会话标题概括为简体中文（保留专业英文术语）并随对话进度动态演进，支持顶栏与会话右键一键刷新、单会话防覆写锁定及 `Settings -> General` 模型/思考深度/钥匙串密钥配置 | macOS，Antigravity App 2.32.0+（已验证 2.37.0） | 1.0.0 |
| [antigravity-notification-dedup](plugins/antigravity-notification-dedup/README.md) | 消除多开窗口时的重复系统通知与多重提示音：跨窗口按通知 ID / 会话 ID / 标题正文原子去重（严格只弹 1 次），并在任意聚焦窗口正查看该会话时自动抑制后台窗口误弹通知 | macOS，Antigravity App 2.32.0+（已验证 2.42.0） | 1.0.0 |

## 逐个插件安装与管理命令

从仓库根目录按需执行以下任意插件的校验、测试、安装与状态检查：

```sh
# antigravity-metrics：验证源码语法与统计逻辑
npm --prefix plugins/antigravity-metrics run check
npm --prefix plugins/antigravity-metrics test

# 查看本机已安装服务的状态
npm --prefix plugins/antigravity-metrics run status

# 将当前源码安装或更新到本机
npm --prefix plugins/antigravity-metrics run install:local
```

会话分叉插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-fork run check
npm --prefix plugins/antigravity-fork test
npm --prefix plugins/antigravity-fork run install:local
npm --prefix plugins/antigravity-fork run status
```

外部终端与新会话侧边栏插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-terminal run check
npm --prefix plugins/antigravity-terminal test
npm --prefix plugins/antigravity-terminal run install:local
npm --prefix plugins/antigravity-terminal run status
```

侧边栏会话拖入输入框引用插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-convo-drop run check
npm --prefix plugins/antigravity-convo-drop test
npm --prefix plugins/antigravity-convo-drop run install:local
npm --prefix plugins/antigravity-convo-drop run status
```

项目内会话与独立会话手动排序插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-convo-order run check
npm --prefix plugins/antigravity-convo-order test
npm --prefix plugins/antigravity-convo-order run install:local
npm --prefix plugins/antigravity-convo-order run status
```

文件夹绝对路径复制插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-copy-path run check
npm --prefix plugins/antigravity-copy-path test
npm --prefix plugins/antigravity-copy-path run install:local
npm --prefix plugins/antigravity-copy-path run status
```

对话轮次收藏与导航高亮插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-bookmarks run check
npm --prefix plugins/antigravity-bookmarks test
npm --prefix plugins/antigravity-bookmarks run install:local
npm --prefix plugins/antigravity-bookmarks run status
```

拖入 / 粘贴文件失败路径兜底插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-file-drop run check
npm --prefix plugins/antigravity-file-drop test
npm --prefix plugins/antigravity-file-drop run install:local
npm --prefix plugins/antigravity-file-drop run status
```

本机文件/文件夹右键 Reveal in Finder 插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-reveal-finder run check
npm --prefix plugins/antigravity-reveal-finder test
npm --prefix plugins/antigravity-reveal-finder run install:local
npm --prefix plugins/antigravity-reveal-finder run status
```

右侧栏与内联视频默认声音配置插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-video-sound run check
npm --prefix plugins/antigravity-video-sound test
npm --prefix plugins/antigravity-video-sound run install:local
npm --prefix plugins/antigravity-video-sound run status
```

右侧栏音频预览自动播放与试听对比插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-audio-player run check
npm --prefix plugins/antigravity-audio-player test
npm --prefix plugins/antigravity-audio-player run install:local
npm --prefix plugins/antigravity-audio-player run status
```

超 20MB 大媒体与非原生格式通用流式预览插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-media-preview run check
npm --prefix plugins/antigravity-media-preview test
npm --prefix plugins/antigravity-media-preview run install:local
npm --prefix plugins/antigravity-media-preview run status
```

自动简体中文会话标题概括与随进度更新插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-cn-title run check
npm --prefix plugins/antigravity-cn-title test
npm --prefix plugins/antigravity-cn-title run install:local
npm --prefix plugins/antigravity-cn-title run status
```

多开窗口重复系统通知与提示音原子去重插件单独安装与管理：

```sh
npm --prefix plugins/antigravity-notification-dedup run check
npm --prefix plugins/antigravity-notification-dedup test
npm --prefix plugins/antigravity-notification-dedup run install:local
npm --prefix plugins/antigravity-notification-dedup run status
```

## 后续新增插件

1. 在 `plugins/<插件名>/` 创建同级目录，使用小写英文和短横线命名。
2. 每个插件自行保存源码、说明、安装入口和需要的测试，维护自己的版本号。
3. 在上面的插件表登记用途与兼容的平台。
4. 运行日志、账户数据、本机验证快照和生成的发行包存放在源码之外。

插件可以采用不同语言和运行方式，不要求共享依赖或一起启动。出现实际复用需求后，再增加公共模块。

## 源码与安装副本

`plugins/` 内是日常维护的源码。安装器会将运行需要的文件复制到对应的应用支持目录；修改源码后，需要执行该插件的安装或更新命令才能让运行中的版本生效。

当前指标条的安装目录为 `~/Library/Application Support/Antigravity Metrics`。其登录自启动服务和会话数据不存放在本仓库。

## 隐私与安全

- 所有插件均不包含任何统计埋点或第三方上报，仅通过 `127.0.0.1` 连接 Antigravity 本机调试端口；其中 `antigravity-cn-title` 仅在生成标题时将精简对话文本发送至用户个人配置的 Google 官方 Gemini API（密钥存本机 macOS 钥匙串），其余插件均完全离线本地运行。
- 每个插件均支持随时运行 `npm --prefix plugins/<插件名> run uninstall:local` 彻底卸载本机服务。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
