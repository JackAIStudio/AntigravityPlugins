#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const source = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();
const target = path.join(home, 'Library/Application Support/Antigravity Metrics');
const label = 'local.antigravity.context-meter';
const plist = path.join(home, 'Library/LaunchAgents', `${label}.plist`);
const domain = `gui/${process.getuid()}`;
const logs = path.join(home, 'Library/Logs/Antigravity Metrics');
const xml = v => String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function launch(...args) { return spawnSync('/bin/launchctl',args,{encoding:'utf8'}); }
async function bootstrap(allowExisting = false) {
  if (allowExisting && launch('print',`${domain}/${label}`).status === 0) return;
  let result;
  for (let attempt = 0; attempt < 6; attempt++) {
    result = launch('bootstrap',domain,plist);
    if (result.status === 0) return;
    // launchd can briefly retain the old service while bootout completes.
    if (!/Input\/output error|Bootstrap failed: 5/.test(result.stderr) || attempt === 5) break;
    await delay(250 * (attempt + 1));
  }
  throw new Error(result.stderr || '后台服务启动失败');
}
const command = process.argv[2] || 'status';
if (process.platform !== 'darwin') throw new Error('This installer is for macOS.');
if (command === 'install') {
  fs.mkdirSync(target,{recursive:true}); fs.mkdirSync(path.dirname(plist),{recursive:true}); fs.mkdirSync(logs,{recursive:true});
  launch('bootout',`${domain}/${label}`);
  if (source !== target) for (const file of ['client.js','daemon.mjs','proto.mjs','metrics.mjs','tasks.mjs','quotas.mjs','manage.mjs','README.txt']) fs.copyFileSync(path.join(source,file),path.join(target,file));
  fs.writeFileSync(plist,`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${label}</string>\n<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>--disable-warning=ExperimentalWarning</string><string>${xml(path.join(target,'daemon.mjs'))}</string></array>\n<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>\n<key>StandardOutPath</key><string>${xml(path.join(logs,'meter.log'))}</string><key>StandardErrorPath</key><string>${xml(path.join(logs,'error.log'))}</string>\n<key>WorkingDirectory</key><string>${xml(target)}</string>\n</dict></plist>\n`,{mode:0o644});
  await bootstrap();
  console.log(`已安装并启动。位置：${target}`);
} else if(command==='disable') {
  const r=launch('bootout',`${domain}/${label}`); console.log(r.status===0?'已停止，指标条会移除。':'服务当前未运行。');
} else if(command==='enable') {
  if(!fs.existsSync(plist))throw new Error('尚未安装，请先运行 install');
  await bootstrap(true); console.log('已启用。');
} else if(command==='uninstall') {
  launch('bootout',`${domain}/${label}`);
  fs.rmSync(plist,{force:true});
  console.log(`已卸载自启动并停止。源码保留于 ${target}，不修改 Antigravity 的安装包及会话。`);
} else if(command==='status') {
  const r=launch('print',`${domain}/${label}`);
  console.log(r.status===0?r.stdout.split('\n').filter(l=>/state =|pid =|program =|last exit/.test(l)).join('\n'):'未运行');
  if (!fs.existsSync(path.join(home, 'Library/Application Support/Antigravity/DevToolsActivePort'))) {
    console.log('尚未检测到 Antigravity 本机调试端口。请通过仓库的启动器打开客户端。');
  }
} else throw new Error('使用 install / status / disable / enable / uninstall');
