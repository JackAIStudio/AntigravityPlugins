#!/bin/sh
set -eu

app_path='/Applications/Antigravity.app'
debug_port_file="$HOME/Library/Application Support/Antigravity/DevToolsActivePort"

if [ ! -d "$app_path" ]; then
  printf '%s\n' '请先将 Antigravity 安装到「应用程序」目录。' >&2
  exit 1
fi

if /usr/bin/pgrep -x Antigravity >/dev/null && [ ! -s "$debug_port_file" ]; then
  printf '%s\n' 'Antigravity 已打开。请退出 Antigravity，再双击此启动器连接插件。' >&2
  exit 1
fi

unset ELECTRON_RUN_AS_NODE NODE_OPTIONS
exec /usr/bin/open -a "$app_path" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
