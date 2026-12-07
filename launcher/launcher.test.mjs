import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  DEFAULT_BUNDLE_ID,
  DEFAULT_LAUNCHER_NAME,
  DEFAULT_TARGET_APP,
  buildInfoPlist,
  buildLauncherScript,
  installLauncher,
  isManagedLauncherBundle,
  parseCliArgs,
  readInstalledPlistMetadata,
  resolveBundlePaths,
  uninstallLauncher,
} from './manage.mjs';

function makeExecutable(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
}

test('parseCliArgs 解析默认参数与自定义选项', () => {
  const defaults = parseCliArgs(['install'], '/Users/demo');
  assert.equal(defaults.command, 'install');
  assert.equal(defaults.name, DEFAULT_LAUNCHER_NAME);
  assert.equal(defaults.installDir, '/Users/demo/Applications');
  assert.equal(defaults.appPath, DEFAULT_TARGET_APP);
  assert.equal(defaults.plainIcon, false);

  const custom = parseCliArgs(
    [
      'install',
      '--name',
      'Antigravity Plugins.app',
      '--install-dir',
      '~/MyApps',
      '--app-path',
      '/Applications/Custom Antigravity.app',
      '--plain-icon',
    ],
    '/Users/demo',
  );
  assert.equal(custom.name, 'Antigravity Plugins');
  assert.equal(custom.installDir, '/Users/demo/MyApps');
  assert.equal(custom.appPath, '/Applications/Custom Antigravity.app');
  assert.equal(custom.plainIcon, true);

  assert.throws(() => parseCliArgs(['install', '--name', 'Bad/Name']), /无效的应用名称/);
  assert.throws(() => parseCliArgs(['unknown']), /不支持的命令/);
});

test('buildInfoPlist 生成合法且正确转义的 XML', () => {
  const xml = buildInfoPlist({
    name: 'Antigravity & Plus <1>',
    appPath: '/Applications/Antigravity.app',
    iconMode: 'badge',
  });
  assert.match(xml, /Antigravity &amp; Plus &lt;1&gt;/);
  assert.match(xml, new RegExp(DEFAULT_BUNDLE_ID.replaceAll('.', '\\.')));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-plist-'));
  try {
    const plistPath = path.join(tmp, 'Info.plist');
    fs.writeFileSync(plistPath, xml, 'utf8');
    const lint = spawnSync('/usr/bin/plutil', ['-lint', plistPath], { encoding: 'utf8' });
    assert.equal(lint.status, 0, lint.stdout || lint.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('启动脚本沙箱行为：未运行、已开启插件、原版取消/重启与 SIGTERM 回退', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-script-'));
  try {
    const fakeApp = path.join(tmp, 'Antigravity.app');
    const fakeBin = path.join(fakeApp, 'Contents', 'MacOS', 'Antigravity');
    fs.mkdirSync(path.dirname(fakeBin), { recursive: true });
    fs.writeFileSync(fakeBin, '#!/bin/sh\n', { mode: 0o755 });

    const scriptPath = path.join(tmp, 'AntigravityPlus');
    makeExecutable(
      scriptPath,
      buildLauncherScript({
        name: 'Antigravity Plus',
        appPath: fakeApp,
      }),
    );

    const syntax = spawnSync('/bin/sh', ['-n', scriptPath], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);

    const logFile = path.join(tmp, 'calls.log');
    const stateFile = path.join(tmp, 'ps.state');
    const mockOpen = path.join(tmp, 'mock-open');
    const mockPs = path.join(tmp, 'mock-ps');
    const mockOsascript = path.join(tmp, 'mock-osascript');
    const mockKill = path.join(tmp, 'mock-kill');
    const mockSleep = path.join(tmp, 'mock-sleep');

    makeExecutable(
      mockOpen,
      `#!/bin/sh
printf 'OPEN:%s|NODE_OPT=%s|ELECTRON=%s\\n' "$*" "\${NODE_OPTIONS:-}" "\${ELECTRON_RUN_AS_NODE:-}" >> "${logFile}"
`,
    );
    makeExecutable(
      mockPs,
      `#!/bin/sh
cat "${stateFile}" 2>/dev/null || true
`,
    );
    makeExecutable(
      mockSleep,
      `#!/bin/sh
exit 0
`,
    );
    makeExecutable(
      mockKill,
      `#!/bin/sh
printf 'KILL:%s\\n' "$*" >> "${logFile}"
: > "${stateFile}"
`,
    );
    makeExecutable(
      mockOsascript,
      `#!/bin/sh
if [ "$1" = "-e" ]; then
  printf 'OSA_QUIT:%s\\n' "$2" >> "${logFile}"
  if [ "\${MOCK_QUIT_FAIL:-0}" = "1" ]; then
    exit 1
  fi
  : > "${stateFile}"
  exit 0
fi
printf 'OSA_UI:%s\\n' "$*" >> "${logFile}"
printf '%s\\n' "\${MOCK_DIALOG_CHOICE:-CANCEL}"
`,
    );

    const baseEnv = {
      ...process.env,
      NODE_OPTIONS: '--inspect',
      ELECTRON_RUN_AS_NODE: '1',
      ANTIGRAVITY_LAUNCHER_OPEN_BIN: mockOpen,
      ANTIGRAVITY_LAUNCHER_PS_BIN: mockPs,
      ANTIGRAVITY_LAUNCHER_OSASCRIPT_BIN: mockOsascript,
      ANTIGRAVITY_LAUNCHER_KILL_BIN: mockKill,
      ANTIGRAVITY_LAUNCHER_SLEEP_BIN: mockSleep,
    };

    // 场景 1：未运行时直接带调试参数启动，且清除 NODE_OPTIONS 与 ELECTRON_RUN_AS_NODE
    fs.writeFileSync(stateFile, '', 'utf8');
    fs.writeFileSync(logFile, '', 'utf8');
    let res = spawnSync(scriptPath, [], { env: baseEnv, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    let log = fs.readFileSync(logFile, 'utf8');
    assert.match(
      log,
      /OPEN:-a .*Antigravity\.app --args --remote-debugging-port=0 --remote-debugging-address=127\.0\.0\.1\|NODE_OPT=\|ELECTRON=\n/,
    );

    // 场景 2：已带调试端口运行 -> 仅唤起到前台，不重启、不弹窗
    fs.writeFileSync(
      stateFile,
      `  4242 ${fakeBin} --remote-debugging-port=0 --remote-debugging-address=127.0.0.1\n`,
      'utf8',
    );
    fs.writeFileSync(logFile, '', 'utf8');
    res = spawnSync(scriptPath, [], { env: baseEnv, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /^OPEN:-a .*Antigravity\.app\|NODE_OPT=\|ELECTRON=\n$/);
    assert.doesNotMatch(log, /--remote-debugging-port=/);
    assert.doesNotMatch(log, /OSA_UI/);

    // 场景 3：原版运行无调试参数，用户点「取消」
    fs.writeFileSync(stateFile, `  5151 ${fakeBin}\n`, 'utf8');
    fs.writeFileSync(logFile, '', 'utf8');
    res = spawnSync(scriptPath, [], {
      env: { ...baseEnv, MOCK_DIALOG_CHOICE: 'CANCEL' },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /OSA_UI:/);
    assert.doesNotMatch(log, /OSA_QUIT:/);
    assert.doesNotMatch(log, /OPEN:/);

    // 场景 4：原版运行无调试参数，用户点「重启并连接插件」，且 AppleScript quit 无权限 -> 自动回退 kill -TERM 后重启
    fs.writeFileSync(stateFile, `  6262 ${fakeBin}\n`, 'utf8');
    fs.writeFileSync(logFile, '', 'utf8');
    res = spawnSync(scriptPath, [], {
      env: { ...baseEnv, MOCK_DIALOG_CHOICE: 'RESTART', MOCK_QUIT_FAIL: '1' },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, res.stderr);
    log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /OSA_UI:/);
    assert.match(log, /OSA_QUIT:tell application id "com\.google\.antigravity" to quit/);
    assert.match(log, /KILL:-TERM 6262/);
    assert.match(
      log,
      /OPEN:-a .*Antigravity\.app --args --remote-debugging-port=0 --remote-debugging-address=127\.0\.0\.1/,
    );

    // 场景 5：原版未能自动退出（超时）-> 弹出警告框并退出 1
    fs.writeFileSync(stateFile, `  7373 ${fakeBin}\n`, 'utf8');
    fs.writeFileSync(logFile, '', 'utf8');
    const stickyOsascript = path.join(tmp, 'mock-osascript-sticky');
    makeExecutable(
      stickyOsascript,
      `#!/bin/sh
if [ "$1" = "-e" ]; then
  exit 0
fi
printf 'OSA_UI:%s\\n' "$*" >> "${logFile}"
printf 'RESTART\\n'
`,
    );
    res = spawnSync(scriptPath, [], {
      env: { ...baseEnv, ANTIGRAVITY_LAUNCHER_OSASCRIPT_BIN: stickyOsascript },
      encoding: 'utf8',
    });
    assert.equal(res.status, 1);
    log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /OSA_UI:.*Antigravity 未能自动退出.*Antigravity Plus/);

    // 场景 6：目标 Antigravity.app 不存在 -> 弹窗报错并退出 1
    const missingScriptPath = path.join(tmp, 'MissingLauncher');
    makeExecutable(
      missingScriptPath,
      buildLauncherScript({
        name: 'Antigravity Plus',
        appPath: path.join(tmp, 'DoesNotExist.app'),
      }),
    );
    fs.writeFileSync(logFile, '', 'utf8');
    res = spawnSync(missingScriptPath, [], { env: baseEnv, encoding: 'utf8' });
    assert.equal(res.status, 1);
    log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /OSA_UI:.*找不到 Antigravity/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('端到端安装、受管校验与防误删卸载', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-install-'));
  try {
    const installDir = path.join(tmp, 'Applications');
    const fakeSourceApp = path.join(tmp, 'SourceAntigravity.app');
    const sourceIconDir = path.join(fakeSourceApp, 'Contents', 'Resources');
    fs.mkdirSync(sourceIconDir, { recursive: true });

    const realIcon = '/Applications/Antigravity.app/Contents/Resources/icon.icns';
    if (fs.existsSync(realIcon)) {
      fs.copyFileSync(realIcon, path.join(sourceIconDir, 'icon.icns'));
    } else {
      fs.writeFileSync(path.join(sourceIconDir, 'icon.icns'), 'icns');
    }

    const result = installLauncher({
      name: 'Antigravity Plus',
      installDir,
      appPath: fakeSourceApp,
      plainIcon: !fs.existsSync(realIcon),
      registerSystem: false,
    });

    const paths = resolveBundlePaths({ name: 'Antigravity Plus', installDir });
    assert.equal(result.bundleDir, paths.bundleDir);
    assert.equal(fs.existsSync(paths.executablePath), true);
    assert.equal(fs.existsSync(paths.iconPath), true);
    assert.equal(isManagedLauncherBundle(paths.bundleDir), true);

    const meta = readInstalledPlistMetadata(paths.infoPlistPath);
    assert.equal(meta.CFBundleDisplayName, 'Antigravity Plus');
    assert.equal(meta.AntigravityLauncherTargetApp, fakeSourceApp);

    // 卸载受管应用成功
    const removed = uninstallLauncher({ name: 'Antigravity Plus', installDir });
    assert.equal(removed.removed, true);
    assert.equal(fs.existsSync(paths.bundleDir), false);

    // 伪造一个非受管的同名第三方 App，验证不会误覆盖也不会误卸载
    const thirdParty = path.join(installDir, 'ThirdParty.app', 'Contents');
    fs.mkdirSync(thirdParty, { recursive: true });
    fs.writeFileSync(
      path.join(thirdParty, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.other</string></dict></plist>`,
      'utf8',
    );
    assert.throws(
      () =>
        installLauncher({
          name: 'ThirdParty',
          installDir,
          appPath: fakeSourceApp,
          plainIcon: true,
          registerSystem: false,
        }),
      /非本工具创建/,
    );
    assert.throws(
      () => uninstallLauncher({ name: 'ThirdParty', installDir }),
      /拒绝卸载非本工具创建/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
