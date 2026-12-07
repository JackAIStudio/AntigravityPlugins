#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { AudioPlayerStore, formatModeLabel, installedVersion, isSupported } from './audio-player.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(os.homedir(), 'Library/Application Support/Antigravity Audio Player');
const configFile = path.join(target, 'config.json');
const label = 'local.antigravity.audio-player';
const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${label}.plist`);
const logs = path.join(os.homedir(), 'Library/Logs/Antigravity Audio Player');
const domain = `gui/${process.getuid()}`;
const xml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const launch = (...args) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });

async function bootstrap(allowExisting = false) {
  if (allowExisting && launch('print', `${domain}/${label}`).status === 0) return;
  let result;
  for (let attempt = 0; attempt < 6; attempt++) {
    result = launch('bootstrap', domain, plist);
    if (result.status === 0) return;
    if (!/Input\/output error|Bootstrap failed: 5/.test(result.stderr) || attempt === 5) break;
    await delay(250 * (attempt + 1));
  }
  throw new Error(result.stderr || '后台服务启动失败');
}

const command = process.argv[2] || 'status';
if (process.platform !== 'darwin') throw new Error('此安装器适用于 macOS。');

if (command === 'install') {
  if (!isSupported(installedVersion())) {
    throw new Error(`当前客户端 ${installedVersion() || '未知'} 低于最低支持版本 2.32.0。`);
  }
  for (const dir of [target, path.dirname(plist), logs]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  launch('bootout', `${domain}/${label}`);
  if (source !== target) {
    for (const file of ['client.js', 'audio-player.mjs', 'daemon.mjs', 'manage.mjs', 'README.txt']) {
      fs.copyFileSync(path.join(source, file), path.join(target, file));
    }
  }
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>--disable-warning=ExperimentalWarning</string><string>${xml(path.join(target, 'daemon.mjs'))}</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer><key>ExitTimeOut</key><integer>15</integer>
<key>WorkingDirectory</key><string>${xml(target)}</string>
<key>StandardOutPath</key><string>${xml(path.join(logs, 'audio-player.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logs, 'error.log'))}</string>
</dict></plist>\n`, { mode: 0o644 });
  await bootstrap();
  console.log(`已安装并启动 Antigravity Audio Player。位置：${target}`);
} else if (command === 'disable') {
  const r = launch('bootout', `${domain}/${label}`);
  console.log(r.status === 0 ? '已停止，右侧栏音频播放控制及设置项会移除。' : '服务当前未运行。');
} else if (command === 'enable') {
  if (!fs.existsSync(plist)) throw new Error('尚未安装，请先运行 install');
  await bootstrap(true);
  console.log('已启用。');
} else if (command === 'uninstall') {
  launch('bootout', `${domain}/${label}`);
  fs.rmSync(plist, { force: true });
  console.log(`已卸载自启动。安装文件与配置保留于 ${target}。`);
} else if (command === 'status') {
  const r = launch('print', `${domain}/${label}`);
  console.log(r.status === 0 ? r.stdout.split('\n').filter(l => /state =|pid =|last exit/.test(l)).join('\n') : '未运行');
  console.log(`Antigravity ${installedVersion() || '未知'}；${isSupported(installedVersion()) ? '满足最低版本要求（>= 2.32.0）' : '低于最低支持版本 2.32.0'}`);
  const store = new AudioPlayerStore(configFile);
  const pct = Math.round(store.config.rememberedVolume * 100);
  console.log(`当前自动播放：${formatModeLabel(store.config.autoplayMode)}；记住音量：${store.config.rememberVolume ? '开' : '关'}（${store.config.rememberedMuted ? '静音' : '有声'} · ${pct}%）；单曲循环：${store.config.loop ? '开' : '关'}；同进度对比：${store.config.syncTime ? '开' : '关'}`);
  if (!fs.existsSync(path.join(os.homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'))) {
    console.log('尚未检测到 Antigravity 本机调试端口。请通过仓库的启动器打开客户端。');
  }
} else {
  throw new Error('使用 install / status / disable / enable / uninstall');
}
