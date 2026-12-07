Antigravity CN Title 1.0.0
===========================

自动将 Antigravity 左侧边栏默认生成的英文会话标题概括为简体中文（保留专业英文术语），
支持随对话进度动态演进、顶栏与会话右键一键刷新、单会话防覆写锁定以及 Settings -> General 持久配置。

常用管理命令（在插件源码目录或安装目录执行）：
  node manage.mjs status      查看服务、模型与钥匙串密钥状态
  node manage.mjs disable     暂时停用并移除界面注入元素
  node manage.mjs enable      重新启用后台服务
  node manage.mjs uninstall   卸载自启动项（保留配置与钥匙串密钥）

数据与日志位置：
  配置与状态：~/Library/Application Support/Antigravity CN Title/
  日志目录：  ~/Library/Logs/Antigravity CN Title/
  API 密钥：  macOS 登录钥匙串（服务名 antigravity-gemini-api）
