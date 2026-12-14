# Antigravity Convo Order

在 macOS 的 Antigravity `2.38.0+`（已验证 `2.39.0`）按项目分组视图中，直接在侧栏 **Conversations** 与 **Projects** 标题栏右侧（`+` 按钮左边）提供独立的一键排序切换按钮，可分别切换「手动排序」与「最近更新」，并直接拖动调整会话顺序并持久保存。

## 使用

1. 确保侧栏按项目分组（默认 **Group By → Project**）。
2. 在 **Conversations**（底部独立会话区）或 **Projects**（各项目内会话）标题栏右侧的 `+` 按钮左边，点击上下箭头图标 `⇅` 一键切换排序模式：
   - **蓝色高亮（手动排序）**：按住该分区内的会话行上下拖动到目标位置即可保存顺序。项目内长列表点开 **Show More** 拖到前面的旧会话，在点 **Show Less** 收起或重开客户端后仍可见，且在折叠状态下也可继续拖动微调。
   - **中性灰色（最近更新）**：恢复原生按最近更新时间排序。再次点亮按钮即可恢复之前排好的顺序。
3. **Conversations** 与 **Projects** 两个分区相互独立，可按需只对其中一个开启手动排序；悬停按钮可即时查看当前排序状态。

首次进入手动模式以当时的列表为起点。新出现的会话自动排在所属组顶部，之后可自由拖动；每个组独立记忆顺序，升级自 `1.0.0` 时会自动继承既有分组排序数据。项目文件夹排序仍由原生 **Customize Sidebar → Sort By** 控制；拖到置顶区、其他项目、输入框引用（含 `antigravity-convo-drop`）或分屏区域时，仍由原生和对应插件无缝处理。在 **Group By → None**、**Status / Inbox** 或 **Archived Only** 视图下自动让位给原生行为。

## 安装与管理

需要 macOS、Node.js 24 或以上版本，以及 Antigravity `2.38.0+`。在本插件目录中运行以下命令：

```sh
npm run check
npm test
npm run install:local
npm run status
```

退出已经普通启动的 Antigravity，再通过 `Antigravity Plus.app` 或双击仓库根目录的 [open-antigravity.command](../../open-antigravity.command) 打开客户端。在带调试连接打开的窗口里安装、升级、启用或停用插件，侧栏会自动热更新，无需重启客户端。

```sh
npm run disable
npm run enable
npm run uninstall:local
```

插件通过仓库启动器开启的本机调试连接加载。安装位置为 `~/Library/Application Support/Antigravity Convo Order`，服务名为 `local.antigravity.convo-order`。分区模式（`mode.standalone`、`mode.projects`）和各组会话 ID 顺序保存在 Antigravity 自身的本机设置中，以 `antigravity-convo-order.v1.` 开头。停用或移除服务后仍保留这些设置，方便重新启用。

## 实现与适配

`2.0.0` 不再依赖已封装在闭包中的混淆全局函数名，而是通过稳定的语义 React Props 与 DOM 几何属性适配 Antigravity `2.39.0+`：

- 从全量分组数据计算排序并回填原生分页平铺行，同时同步原生拖拽白名单，保证从 **Show More** 下方提权上来的旧会话在折叠态仍可直接拖动。
- 复用原生悬浮拖拽卡片、虚线落点槽位、150ms 平移动画与边缘自动滚动；采用静态槽位边界映射避免拖动抖动，并在拖出侧栏或跨区时立即清空预览、交还原生处理。
