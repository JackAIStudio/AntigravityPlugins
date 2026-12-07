# Antigravity Convo Order

在 macOS 的 Antigravity 2.38.0 中，按项目分组时，可以在每个项目内部和侧栏底部的 Conversations 列表拖动会话并保存位置。

## 使用

1. 在侧栏顶部点击滑块图标 **Customize Sidebar**，将 **Group By** 设为 **Project**。
2. 打开 **会话排序**，选择 **手动排序**。按住会话行，拖到同一组中的目标位置后松手。长列表先点 **Show More** 展开，移到前面的旧会话在收起和重开后仍可见。
3. 选择 **最近更新** 可恢复原生时间排序。再次选择 **手动排序** 会恢复已排好的位置。

首次进入手动模式以当时的列表为起点。新出现的会话在所属组顶部显示，之后可以拖动。每个组独立记录顺序。项目文件夹的顺序仍由原生 **Sort By** 控制。在 **Group By → None** 的单列表视图，原生 **Sort By → Manual Order / Last Updated** 已经可以切换。置顶、归档、状态和收件箱视图沿用客户端自身的行为。

## 安装与管理

需要 macOS、Node.js 24 或以上版本，以及 Antigravity 2.38.0。在本插件目录中运行以下命令。

```sh
npm run check
npm test
npm run install:local
npm run status
```

退出已经普通启动的 Antigravity，再双击仓库根目录的 [open-antigravity.command](../../open-antigravity.command)。在通过启动器打开的窗口里安装、启用或停用插件，侧栏会自动刷新。

```sh
npm run disable
npm run enable
npm run uninstall:local
```

插件通过仓库启动器开启的本机调试连接加载。安装位置为 `~/Library/Application Support/Antigravity Convo Order`，服务名为 `local.antigravity.convo-order`。模式和各组的会话 ID 顺序保存在 Antigravity 自身的本机设置中，以 `antigravity-convo-order.v1.` 开头。停用或移除服务后仍保留这些设置，方便重新启用。

## 实现与适配

插件沿用原生菜单和鼠标拖动。它从完整会话组计算次序，再填入原生分页显示的行，因此可以将默认六行以外的旧会话固定到前面。拖到其他项目、置顶区、输入框和分屏区域时，仍由原生拖放流程处理。代码只在识别到 2.38.0 的侧栏渲染结构时加载。客户端更新后需要重新验证适配。
