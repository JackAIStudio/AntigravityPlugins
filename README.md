# Antigravity 插件集合

集中维护自用的 Antigravity 插件和客户端增强工具。整个集合使用一个 Git 仓库，每个插件在 `plugins/` 下拥有独立目录，单独安装、测试和管理版本。

这里的“插件”也包含运行时界面补丁，并不表示全部采用 Antigravity 官方插件接口。

## 目录结构

```text
AntigravityPlugins/
├── README.md
├── .gitignore
└── plugins/
    └── antigravity-metrics/
        ├── README.md
        ├── package.json
        ├── client.js
        ├── daemon.mjs
        ├── metrics.mjs
        ├── quotas.mjs
        ├── manage.mjs
        ├── metrics.test.mjs
        ├── quotas.test.mjs
        └── README.txt
```

## 当前插件

| 插件 | 作用 | 平台 | 版本 |
| --- | --- | --- | --- |
| [antigravity-metrics](plugins/antigravity-metrics/README.md) | 在输入框底部单行显示上下文、缓存命中率、输出 token、会话生成均速和两组账户额度 | macOS，已验证 Antigravity App 2.32.1 | 1.4.0 |

从集合根目录执行：

```sh
# 验证源码语法与统计逻辑
npm --prefix plugins/antigravity-metrics run check
npm --prefix plugins/antigravity-metrics test

# 查看本机已安装服务的状态
npm --prefix plugins/antigravity-metrics run status

# 将当前源码安装或更新到本机
npm --prefix plugins/antigravity-metrics run install:local
```

当前插件仅使用 Node.js 标准库，无需先运行 `npm install`。

## 后续新增插件

1. 在 `plugins/<插件名>/` 创建同级目录，使用小写英文和短横线命名。
2. 每个插件自行保存源码、说明、安装入口和需要的测试，维护自己的版本号。
3. 在上面的插件表登记用途与兼容的平台。
4. 运行日志、账户数据、本机验证快照和生成的发行包存放在源码之外。

插件可以采用不同语言和运行方式，不要求共享依赖或一起启动。出现实际复用需求后，再增加公共模块。

## 源码与安装副本

`plugins/` 内是日常维护的源码。安装器会将运行需要的文件复制到对应的应用支持目录；修改源码后，需要执行该插件的安装或更新命令才能让运行中的版本生效。

当前指标条的安装目录为 `~/Library/Application Support/Antigravity Metrics`。其登录自启动服务和会话数据不存放在本仓库。
