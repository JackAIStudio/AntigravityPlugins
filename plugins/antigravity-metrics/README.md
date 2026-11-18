# Antigravity Metrics

在 Antigravity 桌面版的输入框底部添加单行指标条：

- 当前上下文已用 token / 实际预算。
- 最近一次请求的缓存命中率。
- 本轮输出 token，以及当前会话的生成均速。
- Gemini、Claude / GPT 两组账户的每周和 5 小时剩余额度。

悬停查看图标说明，点击展开详细统计及额度重置时间。当前版本为 **1.4.0**。

## 运行环境

- macOS。
- Node.js 24 或更新版本，仅使用标准库。
- 已验证 Antigravity App 2.32.1。

这是本地只读统计与运行时界面增强工具。它使用客户端已开启的本机调试连接，在页面中插入指标条；不修改 `app.asar`，不上传会话内容。后续客户端如果调整内部数据格式或页面结构，可能需要适配。

## 开发与安装

在本目录执行，无需安装 npm 依赖：

```sh
npm run check
npm test
npm run install:local
npm run status
```

安装命令也用于升级已安装版本，会重新加载指标条的后台服务。

```sh
npm run disable          # 停用并移除运行中的指标条
npm run enable           # 重新启用
npm run uninstall:local  # 移除自启动，保留安装目录中的源码
```

安装位置：`~/Library/Application Support/Antigravity Metrics`。

登录自启动配置：`~/Library/LaunchAgents/local.antigravity.context-meter.plist`。

日志位置：`~/Library/Logs/Antigravity Metrics`，只记录启动与连接状态。

## 统计口径

| 指标 | 口径 |
| --- | --- |
| 上下文 | 最近一次请求的平台估算值，以实际输入与缓存读取之和为下限；预算优先采用请求记录中的真实上限 |
| 缓存命中率 | 缓存读取 token ÷（新增输入 token + 缓存读取 token）；按 token 占比统计，无输入数据时显示 `—` |
| 本轮输出 | 最近一条用户消息之后，当前主会话模型请求的输出总和，包括思考 |
| 会话生成均速 | 按当前会话、模型和思考档位，用有效请求的总输出（含思考）除以这些请求的流式耗时总和 |
| 账户额度 | 来自本机 `RetrieveUserQuotaSummary` 接口，两组账户额度分别保留每周和 5 小时的剩余比例与重置时间 |

计入均速的请求须有正的输出 token 数，且流式计时至少 2 秒。极短的流式时长可能来自整批返回。模型或思考档位切换后，均速使用所选档位在当前会话里的历史样本。没有有效样本时显示 `—`。

详情显示有效样本数和所选模型最近一次请求的生成速度、首 token 等待、流式耗时和总输出。会话数据约每 1.2 秒检查一次，随请求记录更新。账户额度每 30 秒刷新。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `client.js` | 单行界面、图标、悬停说明和详情弹层 |
| `daemon.mjs` | 发现本机服务、连接客户端、定时更新指标 |
| `metrics.mjs` | 只读解析会话数据库与 token 统计 |
| `quotas.mjs` | 额度数据解析、缓存和刷新 |
| `manage.mjs` | macOS 安装、启停与卸载 |
| `*.test.mjs` | 统计口径与额度异常处理的测试 |
| `README.txt` | 安装副本随附的简要使用说明 |

开发者说明维护在本文件；面向本机用户的使用方式有变化时，同时更新 `README.txt`。
