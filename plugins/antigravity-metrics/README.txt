Antigravity 上下文、工作时长与账户额度指标条 1.5.1

适配并验证：macOS、Antigravity App 2.32.2 和 2.33.0、Node.js 24。

输入框底部单行显示上下文已用 / 总量、最近请求缓存命中率、Agent 累计工作时长、会话生成均速，以及 Gemini 和 Claude/GPT 的每周和 5 小时剩余额度。
时钟表示当前会话的 Agent 累计工作时长，包含模型等待、生成和工具执行，重叠区间只计一次。没有可用计时的会话显示“—”。悬停可查看完整指标说明。
缓存命中率 = 最近一次请求的缓存读取 token ÷（新增输入 token + 缓存读取 token），保留一位小数；没有输入数据时显示“—”。它是输入 token 的缓存占比，不是命中请求次数占比。
常驻栏不再显示重复的上下文进度条和百分比；点击展开后仍可查看详细使用率。极窄窗口保持单行，可横向滚动。
账户额度来自 Antigravity 的 RetrieveUserQuotaSummary 接口，每 30 秒刷新；展开详情可查看重置倒计时及北京时间。点击弹层顶部的「显示 Claude/GPT 额度」可同时控制底栏和弹层里的周额度与 5 小时额度，默认勾选，应用重开后保留偏好。
缺少的额度显示“—”；临时断连保留最近数据并标明“待刷新”，不把缺失数据当成 100%。
点击指标条查看输入与缓存、思考与响应、有效样本数、最近一次生成速度、首 token 等待和会话累计统计。
弹层中的本轮总输出从最近一条用户消息起计算，包括思考、回复与工具调用内容。
会话生成均速按当前模型和思考档位计算，用有效请求的总输出 token（含思考）除以流式耗时总和。有效请求须有正的输出，且流式计时至少 2 秒。没有有效样本时显示“—”。
数字来自当前会话的本机数据库，随着请求记录更新（约 1.2 秒轮询）。
上下文使用最近一次请求的估算值，并以实际输入 + 缓存读取为下限；512K 等预算从实际请求记录读取。
模型切换后，预算优先取新模型的本机配置，旧用量在详情中标明来源。

实现：本地只读统计 + 运行时界面增强。使用客户端已经开启的本机调试端口，不修改 app.asar，不上传任何会话，不更改主题、字体、权限或模型配置。
macOS LaunchAgent 在登录后运行。通过仓库中的 open-antigravity.command 启动客户端后，指标条会自动连接。停止服务会移除指标条。
内部数据格式或页面结构如果在未来版本发生变化，可能需要适配。

安装：node manage.mjs install
状态：node manage.mjs status
停用：node manage.mjs disable
启用：node manage.mjs enable
卸载：node manage.mjs uninstall

安装位置：~/Library/Application Support/Antigravity Metrics
自启动：~/Library/LaunchAgents/local.antigravity.context-meter.plist
日志：~/Library/Logs/Antigravity Metrics（只记录启动和连接状态，不记录会话内容）

不依赖第三方 Node 包。实现参考了公开数据格式和船板项目的指标思路，未安装其主题、字体或汉化组件。
