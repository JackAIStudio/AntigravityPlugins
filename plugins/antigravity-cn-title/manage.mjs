#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ConfigStore,
  KeychainStore,
  TitleStateStore,
  formatFocusStrategyLabel,
  formatModeLabel,
  installedVersion,
  isSupported,
} from './store.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(os.homedir(), 'Library/Application Support/Antigravity CN Title');
const configFile = path.join(target, 'config.json');
const stateFile = path.join(target, 'state.json');
const label = 'local.antigravity.cn-title';
const plist = path.join(os.homedir(), 'Library/LaunchAgents', `${label}.plist`);
const logs = path.join(os.homedir(), 'Library/Logs/Antigravity CN Title');
const domain = `gui/${process.getuid()}`;
const xml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
const launch = (...args) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });

const RUNTIME_FILES = [
  'client.js',
  'proto.mjs',
  'store.mjs',
  'transcript.mjs',
  'gemini.mjs',
  'engine.mjs',
  'daemon.mjs',
  'manage.mjs',
  'README.txt',
];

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
    for (const file of RUNTIME_FILES) {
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
<key>StandardOutPath</key><string>${xml(path.join(logs, 'cn-title.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logs, 'error.log'))}</string>
</dict></plist>\n`, { mode: 0o644 });
  await bootstrap();
  console.log(`已安装并启动 Antigravity CN Title。位置：${target}`);
} else if (command === 'disable') {
  const r = launch('bootout', `${domain}/${label}`);
  console.log(r.status === 0 ? '已停止，顶栏按钮、会话菜单项与设置页配置卡片会移除。' : '服务当前未运行。');
} else if (command === 'enable') {
  if (!fs.existsSync(plist)) throw new Error('尚未安装，请先运行 install');
  await bootstrap(true);
  console.log('已启用。');
} else if (command === 'uninstall') {
  launch('bootout', `${domain}/${label}`);
  fs.rmSync(plist, { force: true });
  console.log(`已卸载自启动。安装文件与配置保留于 ${target}（macOS 钥匙串中的密钥不会被删除）。`);
} else if (command === 'status') {
  const r = launch('print', `${domain}/${label}`);
  console.log(r.status === 0 ? r.stdout.split('\n').filter(l => /state =|pid =|last exit/.test(l)).join('\n') : '未运行');
  console.log(`Antigravity ${installedVersion() || '未知'}；${isSupported(installedVersion()) ? '满足最低版本要求（>= 2.32.0）' : '低于最低支持版本 2.32.0'}`);
  const cfgStore = new ConfigStore(configFile);
  const stStore = new TitleStateStore(stateFile);
  const kc = new KeychainStore({ service: cfgStore.config.keychainService, account: cfgStore.config.keychainAccount });
  const ks = kc.status();
  const stats = stStore.stats();
  console.log(`更新策略：${formatModeLabel(cfgStore.config.mode)}；概括重心：${formatFocusStrategyLabel(cfgStore.config.focusStrategy)}；进度间隔：每 ${cfgStore.config.updateEveryTurns} 轮`);
  console.log(`概括模型：${cfgStore.config.model}（thinking=${cfgStore.config.thinkingLevel}）`);
  console.log(`Gemini API Key：${ks.configured ? `已配置（${ks.source} · ${ks.account} · ${ks.masked}）` : '未配置（可在 Settings -> General 保存）'}`);
  console.log(`会话跟踪：已概括 ${stats.summarized} 条；已锁定 ${stats.locked} 条`);
  if (!fs.existsSync(path.join(os.homedir(), 'Library/Application Support/Antigravity/DevToolsActivePort'))) {
    console.log('尚未检测到 Antigravity 本机调试端口。请通过仓库的启动器打开客户端。');
  }
} else {
  throw new Error('使用 install / status / disable / enable / uninstall');
}
