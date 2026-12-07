#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAUNCHER_VERSION = '1.0.0';
export const DEFAULT_LAUNCHER_NAME = 'Antigravity Plus';
export const DEFAULT_TARGET_APP = '/Applications/Antigravity.app';
export const DEFAULT_BUNDLE_ID = 'local.antigravity-plugins.launcher';
export const EXECUTABLE_NAME = 'AntigravityPlus';
export const TARGET_BUNDLE_ID = 'com.google.antigravity';

const LSREGISTER_PATH =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

export function getDefaultInstallDir(homeDir = os.homedir()) {
  return path.join(homeDir, 'Applications');
}

export function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function shSingleQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function parseCliArgs(argv, homeDir = os.homedir()) {
  const args = [...argv];
  let command = 'status';
  if (args.length > 0 && !args[0].startsWith('-')) {
    command = args.shift();
  }

  const options = {
    command,
    name: DEFAULT_LAUNCHER_NAME,
    installDir: getDefaultInstallDir(homeDir),
    appPath: DEFAULT_TARGET_APP,
    plainIcon: false,
    help: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
      continue;
    }
    if (arg === '--plain-icon') {
      options.plainIcon = true;
      continue;
    }
    if (arg === '--name') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--name 缺少参数值');
      }
      options.name = next.replace(/\.app$/i, '').trim();
      i += 1;
      continue;
    }
    if (arg === '--install-dir') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--install-dir 缺少参数值');
      }
      options.installDir = path.resolve(next.replace(/^~(?=$|\/)/, homeDir));
      i += 1;
      continue;
    }
    if (arg === '--app-path') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--app-path 缺少参数值');
      }
      options.appPath = path.resolve(next.replace(/^~(?=$|\/)/, homeDir));
      i += 1;
      continue;
    }
    throw new Error(`未知参数: ${arg}`);
  }

  if (!options.name || /[/\\:\0]/.test(options.name)) {
    throw new Error(`无效的应用名称: ${options.name}`);
  }

  if (!['install', 'status', 'uninstall'].includes(options.command) && !options.help) {
    throw new Error(`不支持的命令: ${options.command}（可用命令: install, status, uninstall）`);
  }

  return options;
}

export function resolveBundlePaths({ name = DEFAULT_LAUNCHER_NAME, installDir = getDefaultInstallDir() } = {}) {
  const bundleDir = path.join(installDir, `${name}.app`);
  const contentsDir = path.join(bundleDir, 'Contents');
  const macOSDir = path.join(contentsDir, 'MacOS');
  const resourcesDir = path.join(contentsDir, 'Resources');
  return {
    bundleDir,
    contentsDir,
    macOSDir,
    resourcesDir,
    infoPlistPath: path.join(contentsDir, 'Info.plist'),
    pkgInfoPath: path.join(contentsDir, 'PkgInfo'),
    executablePath: path.join(macOSDir, EXECUTABLE_NAME),
    iconPath: path.join(resourcesDir, 'AppIcon.icns'),
  };
}

export function buildInfoPlist({
  name = DEFAULT_LAUNCHER_NAME,
  bundleId = DEFAULT_BUNDLE_ID,
  version = LAUNCHER_VERSION,
  appPath = DEFAULT_TARGET_APP,
  iconMode = 'badge',
} = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>${xmlEscape(name)}</string>
  <key>CFBundleExecutable</key>
  <string>${xmlEscape(EXECUTABLE_NAME)}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${xmlEscape(bundleId)}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${xmlEscape(name)}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${xmlEscape(version)}</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>LSUIElement</key>
  <false/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>AntigravityLauncherManaged</key>
  <true/>
  <key>AntigravityLauncherTargetApp</key>
  <string>${xmlEscape(appPath)}</string>
  <key>AntigravityLauncherIconMode</key>
  <string>${xmlEscape(iconMode)}</string>
</dict>
</plist>
`;
}

export function buildLauncherScript({
  name = DEFAULT_LAUNCHER_NAME,
  appPath = DEFAULT_TARGET_APP,
  targetBundleId = TARGET_BUNDLE_ID,
} = {}) {
  return `#!/bin/sh
set -eu

APP_NAME=${shSingleQuote(name)}
APP_PATH=${shSingleQuote(appPath)}
APP_BIN="$APP_PATH/Contents/MacOS/Antigravity"
APP_BUNDLE_ID=${shSingleQuote(targetBundleId)}
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ICON_PATH="$SCRIPT_DIR/../Resources/AppIcon.icns"

OPEN_BIN="\${ANTIGRAVITY_LAUNCHER_OPEN_BIN:-/usr/bin/open}"
PS_BIN="\${ANTIGRAVITY_LAUNCHER_PS_BIN:-/bin/ps}"
OSASCRIPT_BIN="\${ANTIGRAVITY_LAUNCHER_OSASCRIPT_BIN:-/usr/bin/osascript}"
KILL_BIN="\${ANTIGRAVITY_LAUNCHER_KILL_BIN:-/bin/kill}"
SLEEP_BIN="\${ANTIGRAVITY_LAUNCHER_SLEEP_BIN:-/bin/sleep}"

show_alert() {
  title="$1"
  message="$2"
  style="\${3:-informational}"
  "$OSASCRIPT_BIN" - "$title" "$message" "$style" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  set alertTitle to item 1 of argv
  set alertMessage to item 2 of argv
  set alertStyle to item 3 of argv
  activate
  if alertStyle is "critical" then
    display alert alertTitle message alertMessage as critical
  else if alertStyle is "warning" then
    display alert alertTitle message alertMessage as warning
  else
    display alert alertTitle message alertMessage as informational
  end if
end run
APPLESCRIPT
}

ask_restart() {
  "$OSASCRIPT_BIN" - "$APP_NAME" "$ICON_PATH" <<'APPLESCRIPT' 2>/dev/null || true
on run argv
  set appTitle to item 1 of argv
  set iconFile to item 2 of argv
  set promptText to "Antigravity 当前未开启插件连接（可能是直接打开了原版，或刚自动更新重启）。" & return & return & "是否优雅退出并重新以插件模式启动？"
  activate
  try
    set iconAlias to POSIX file iconFile
    set dialogResult to display dialog promptText buttons {"取消", "重启并连接插件"} default button "重启并连接插件" cancel button "取消" with title appTitle with icon iconAlias giving up after 60
  on error errMsg number errNum
    if errNum is -128 then
      return "CANCEL"
    end if
    try
      set dialogResult to display dialog promptText buttons {"取消", "重启并连接插件"} default button "重启并连接插件" cancel button "取消" with title appTitle with icon note giving up after 60
    on error
      return "CANCEL"
    end try
  end try
  if gave up of dialogResult then
    return "CANCEL"
  end if
  if button returned of dialogResult is "重启并连接插件" then
    return "RESTART"
  end if
  return "CANCEL"
end run
APPLESCRIPT
}

find_main_process() {
  "$PS_BIN" -ax -o pid=,command= | /usr/bin/awk -v bin="$APP_BIN" '
    {
      pid = $1
      sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "")
      if ($0 == bin || index($0, bin " ") == 1) {
        print pid "\\t" $0
        exit
      }
    }
  '
}

has_debug_flag() {
  case "$1" in
    *"--remote-debugging-port="*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ ! -d "$APP_PATH" ]; then
  show_alert "找不到 Antigravity" "请先将 Antigravity 安装到「应用程序」目录（\${APP_PATH}）。" "critical"
  exit 1
fi

unset ELECTRON_RUN_AS_NODE NODE_OPTIONS

proc_info="$(find_main_process || true)"

if [ -n "$proc_info" ]; then
  main_pid=$(printf '%s\\n' "$proc_info" | /usr/bin/cut -f1)
  main_cmd=$(printf '%s\\n' "$proc_info" | /usr/bin/cut -f2-)

  if has_debug_flag "$main_cmd"; then
    exec "$OPEN_BIN" -a "$APP_PATH"
  fi

  choice="$(ask_restart)"
  if [ "$choice" != "RESTART" ]; then
    exit 0
  fi

  if ! "$OSASCRIPT_BIN" -e "tell application id \\"$APP_BUNDLE_ID\\" to quit" >/dev/null 2>&1; then
    "$KILL_BIN" -TERM "$main_pid" 2>/dev/null || true
  fi

  waited=0
  while [ "$waited" -lt 60 ]; do
    if [ -z "$(find_main_process || true)" ]; then
      break
    fi
    "$SLEEP_BIN" 0.25
    waited=$((waited + 1))
  done

  if [ -n "$(find_main_process || true)" ]; then
    show_alert "Antigravity 未能自动退出" "可能有正在等待确认的窗口。请先手动退出 Antigravity，再重新打开 \${APP_NAME}。" "warning"
    exit 1
  fi

  "$SLEEP_BIN" 0.5
fi

exec "$OPEN_BIN" -a "$APP_PATH" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1
`;
}

export function buildIconSwiftScript() {
  return `import AppKit
import Foundation

guard CommandLine.arguments.count >= 3 else {
  fputs("usage: icon.swift <source-icns> <output-iconset-dir>\\n", stderr)
  exit(2)
}

let sourcePath = CommandLine.arguments[1]
let iconsetDir = CommandLine.arguments[2]

guard let origImg = NSImage(contentsOfFile: sourcePath) else {
  fputs("无法读取原版图标: \\(sourcePath)\\n", stderr)
  exit(1)
}

let canvasSize: CGFloat = 1024
guard let masterRep = NSBitmapImageRep(
  bitmapDataPlanes: nil,
  pixelsWide: Int(canvasSize),
  pixelsHigh: Int(canvasSize),
  bitsPerSample: 8,
  samplesPerPixel: 4,
  hasAlpha: true,
  isPlanar: false,
  colorSpaceName: .deviceRGB,
  bytesPerRow: 0,
  bitsPerPixel: 0
), let masterCtx = NSGraphicsContext(bitmapImageRep: masterRep) else {
  fputs("无法初始化图标画布\\n", stderr)
  exit(1)
}

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = masterCtx
let ctx = masterCtx.cgContext
ctx.interpolationQuality = .high
ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)

// 1. 绘制原版 Antigravity 图标
origImg.draw(in: NSRect(x: 0, y: 0, width: canvasSize, height: canvasSize))

// 2. 严格裁剪在原版图标的 alpha 轮廓内，避免超出 macOS squircle 边界导致系统二次套框
var proposedRect = NSRect(x: 0, y: 0, width: canvasSize, height: canvasSize)
if let maskCG = origImg.cgImage(forProposedRect: &proposedRect, context: nil, hints: nil) {
  ctx.saveGState()
  ctx.clip(to: CGRect(x: 0, y: 0, width: canvasSize, height: canvasSize), mask: maskCG)

  // 右下角 "+" 徽章（CoreGraphics 坐标系原点在左下角）
  let cx: CGFloat = 748
  let cy: CGFloat = 276
  let radius: CGFloat = 120
  let ringWidth: CGFloat = 20

  // 外层纯白呼吸描边环，使角标与蓝色右下脚干净分离
  ctx.setFillColor(NSColor.white.cgColor)
  ctx.fillEllipse(in: CGRect(
    x: cx - radius - ringWidth,
    y: cy - radius - ringWidth,
    width: (radius + ringWidth) * 2,
    height: (radius + ringWidth) * 2
  ))

  // 角标柔和投影
  ctx.saveGState()
  ctx.setShadow(
    offset: CGSize(width: 0, height: -7),
    blur: 18,
    color: NSColor(calibratedRed: 0.15, green: 0.22, blue: 0.55, alpha: 0.30).cgColor
  )
  ctx.setFillColor(NSColor(calibratedRed: 0.23, green: 0.42, blue: 0.96, alpha: 1.0).cgColor)
  ctx.fillEllipse(in: CGRect(x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2))
  ctx.restoreGState()

  // 角标内部蓝-靛紫对角渐变与顶部细微高光
  ctx.saveGState()
  ctx.addEllipse(in: CGRect(x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2))
  ctx.clip()
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  let gradColors = [
    NSColor(calibratedRed: 0.22, green: 0.52, blue: 0.99, alpha: 1.0).cgColor,
    NSColor(calibratedRed: 0.34, green: 0.28, blue: 0.92, alpha: 1.0).cgColor
  ] as CFArray
  if let grad = CGGradient(colorsSpace: colorSpace, colors: gradColors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(
      grad,
      start: CGPoint(x: cx - radius * 0.7, y: cy + radius * 0.8),
      end: CGPoint(x: cx + radius * 0.7, y: cy - radius * 0.8),
      options: []
    )
  }
  let hiColors = [
    NSColor(white: 1.0, alpha: 0.28).cgColor,
    NSColor(white: 1.0, alpha: 0.0).cgColor
  ] as CFArray
  if let hiGrad = CGGradient(colorsSpace: colorSpace, colors: hiColors, locations: [0.0, 1.0]) {
    ctx.drawLinearGradient(
      hiGrad,
      start: CGPoint(x: cx, y: cy + radius),
      end: CGPoint(x: cx, y: cy - radius * 0.1),
      options: []
    )
  }
  ctx.restoreGState()

  // 纯白圆头加号 "+"
  let arm: CGFloat = 56
  let stroke: CGFloat = 32
  ctx.setStrokeColor(NSColor.white.cgColor)
  ctx.setLineWidth(stroke)
  ctx.setLineCap(.round)
  ctx.beginPath()
  ctx.move(to: CGPoint(x: cx - arm, y: cy))
  ctx.addLine(to: CGPoint(x: cx + arm, y: cy))
  ctx.move(to: CGPoint(x: cx, y: cy - arm))
  ctx.addLine(to: CGPoint(x: cx, y: cy + arm))
  ctx.strokePath()

  ctx.restoreGState()
}
NSGraphicsContext.restoreGraphicsState()

guard let masterCG = masterRep.cgImage else {
  fputs("无法提取合成后的图标位图\\n", stderr)
  exit(1)
}
let masterImg = NSImage(cgImage: masterCG, size: NSSize(width: canvasSize, height: canvasSize))

let sizes: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024),
]

try FileManager.default.createDirectory(atPath: iconsetDir, withIntermediateDirectories: true)

for (fileName, px) in sizes {
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: px,
    pixelsHigh: px,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ), let gctx = NSGraphicsContext(bitmapImageRep: rep) else {
    fputs("无法创建 \\(px)px 图标位图\\n", stderr)
    exit(1)
  }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = gctx
  gctx.cgContext.interpolationQuality = .high
  masterImg.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
  NSGraphicsContext.restoreGraphicsState()

  guard let png = rep.representation(using: .png, properties: [:]) else {
    fputs("无法编码 PNG: \\(fileName)\\n", stderr)
    exit(1)
  }
  try png.write(to: URL(fileURLWithPath: iconsetDir).appendingPathComponent(fileName))
}
`;
}

function hasXcodeClt() {
  const res = spawnSync('/usr/bin/xcode-select', ['-p'], { encoding: 'utf8' });
  return res.status === 0 && Boolean(res.stdout?.trim());
}

export function generateLauncherIcon({
  sourceIconPath,
  outputIconPath,
  plainIcon = false,
  tempDir,
}) {
  if (!fs.existsSync(sourceIconPath)) {
    throw new Error(`找不到原版应用图标: ${sourceIconPath}`);
  }

  if (plainIcon) {
    fs.copyFileSync(sourceIconPath, outputIconPath);
    return { iconMode: 'plain', note: '已直接复用原版 Antigravity 图标' };
  }

  if (!hasXcodeClt()) {
    fs.copyFileSync(sourceIconPath, outputIconPath);
    return {
      iconMode: 'plain-fallback',
      note: '未检测到 Xcode Command Line Tools，已自动回退为原版图标',
    };
  }

  const swiftFile = path.join(tempDir, 'render-badge-icon.swift');
  const iconsetDir = path.join(tempDir, 'AppIcon.iconset');
  fs.writeFileSync(swiftFile, buildIconSwiftScript(), 'utf8');

  const renderRes = spawnSync('/usr/bin/swift', [swiftFile, sourceIconPath, iconsetDir], {
    encoding: 'utf8',
    timeout: 60000,
  });
  if (renderRes.status !== 0) {
    fs.copyFileSync(sourceIconPath, outputIconPath);
    return {
      iconMode: 'plain-fallback',
      note: `角标图标渲染失败（已回退为原版图标）: ${(renderRes.stderr || renderRes.stdout || '').trim()}`,
    };
  }

  const icnsRes = spawnSync('/usr/bin/iconutil', ['-c', 'icns', iconsetDir, '-o', outputIconPath], {
    encoding: 'utf8',
    timeout: 30000,
  });
  if (icnsRes.status !== 0) {
    fs.copyFileSync(sourceIconPath, outputIconPath);
    return {
      iconMode: 'plain-fallback',
      note: `iconutil 打包失败（已回退为原版图标）: ${(icnsRes.stderr || icnsRes.stdout || '').trim()}`,
    };
  }

  return { iconMode: 'badge', note: '已生成原版图标 + 右下角 "+" 徽章' };
}

export function readInstalledPlistMetadata(infoPlistPath) {
  if (!fs.existsSync(infoPlistPath)) {
    return null;
  }
  const res = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', infoPlistPath], {
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    return null;
  }
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

export function isManagedLauncherBundle(bundleDir) {
  const infoPlistPath = path.join(bundleDir, 'Contents', 'Info.plist');
  const meta = readInstalledPlistMetadata(infoPlistPath);
  if (!meta) return false;
  return (
    meta.AntigravityLauncherManaged === true ||
    meta.CFBundleIdentifier === DEFAULT_BUNDLE_ID
  );
}

export function inspectAntigravityRuntime(appPath = DEFAULT_TARGET_APP, homeDir = os.homedir()) {
  const appBin = path.join(appPath, 'Contents', 'MacOS', 'Antigravity');
  const debugPortFile = path.join(
    homeDir,
    'Library',
    'Application Support',
    'Antigravity',
    'DevToolsActivePort',
  );
  const psRes = spawnSync('/bin/ps', ['-ax', '-o', 'pid=,command='], { encoding: 'utf8' });
  let running = false;
  let pid = null;
  let hasDebugFlag = false;

  if (psRes.status === 0 && psRes.stdout) {
    for (const rawLine of psRes.stdout.split('\n')) {
      const match = rawLine.match(/^\s*(\d+)\s+(.*)$/);
      if (!match) continue;
      const linePid = Number(match[1]);
      const cmd = match[2];
      if (cmd === appBin || cmd.startsWith(`${appBin} `)) {
        running = true;
        pid = linePid;
        hasDebugFlag = cmd.includes('--remote-debugging-port=');
        break;
      }
    }
  }

  let debugPort = null;
  if (fs.existsSync(debugPortFile)) {
    const content = fs.readFileSync(debugPortFile, 'utf8').trim();
    const firstLine = content.split(/\r?\n/)[0]?.trim();
    if (firstLine && /^\d+$/.test(firstLine)) {
      debugPort = Number(firstLine);
    }
  }

  return {
    appInstalled: fs.existsSync(appPath),
    running,
    pid,
    hasDebugFlag,
    debugPort,
  };
}

export function installLauncher({
  name = DEFAULT_LAUNCHER_NAME,
  installDir = getDefaultInstallDir(),
  appPath = DEFAULT_TARGET_APP,
  plainIcon = false,
  registerSystem = true,
} = {}) {
  if (!fs.existsSync(appPath)) {
    throw new Error(`找不到目标应用 ${appPath}，请先将 Antigravity 安装到该路径。`);
  }

  const sourceIconPath = path.join(appPath, 'Contents', 'Resources', 'icon.icns');
  const targetPaths = resolveBundlePaths({ name, installDir });

  if (fs.existsSync(targetPaths.bundleDir) && !isManagedLauncherBundle(targetPaths.bundleDir)) {
    throw new Error(
      `目标路径已存在非本工具创建的应用程序，为防误覆盖已中止: ${targetPaths.bundleDir}`,
    );
  }

  fs.mkdirSync(installDir, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-launcher-'));

  try {
    const stagingPaths = resolveBundlePaths({ name, installDir: tempRoot });
    fs.mkdirSync(stagingPaths.macOSDir, { recursive: true });
    fs.mkdirSync(stagingPaths.resourcesDir, { recursive: true });

    const iconResult = generateLauncherIcon({
      sourceIconPath,
      outputIconPath: stagingPaths.iconPath,
      plainIcon,
      tempDir: tempRoot,
    });

    const plistXml = buildInfoPlist({
      name,
      bundleId: DEFAULT_BUNDLE_ID,
      version: LAUNCHER_VERSION,
      appPath,
      iconMode: iconResult.iconMode,
    });
    fs.writeFileSync(stagingPaths.infoPlistPath, plistXml, 'utf8');
    fs.writeFileSync(stagingPaths.pkgInfoPath, 'APPL????', 'utf8');

    const launcherScript = buildLauncherScript({
      name,
      appPath,
      targetBundleId: TARGET_BUNDLE_ID,
    });
    fs.writeFileSync(stagingPaths.executablePath, launcherScript, { mode: 0o755 });
    fs.chmodSync(stagingPaths.executablePath, 0o755);

    const syntaxCheck = spawnSync('/bin/sh', ['-n', stagingPaths.executablePath], {
      encoding: 'utf8',
    });
    if (syntaxCheck.status !== 0) {
      throw new Error(`生成的启动脚本语法校验失败: ${syntaxCheck.stderr}`);
    }

    // 校验 Info.plist 合法性
    const plistCheck = spawnSync('/usr/bin/plutil', ['-lint', stagingPaths.infoPlistPath], {
      encoding: 'utf8',
    });
    if (plistCheck.status !== 0) {
      throw new Error(`生成的 Info.plist 校验失败: ${plistCheck.stdout || plistCheck.stderr}`);
    }

    // ad-hoc 签名，避免在较新 macOS 上显示未签名异常
    let signed = false;
    if (fs.existsSync('/usr/bin/codesign')) {
      const signRes = spawnSync(
        '/usr/bin/codesign',
        ['--force', '--deep', '--sign', '-', stagingPaths.bundleDir],
        { encoding: 'utf8' },
      );
      signed = signRes.status === 0;
    }

    // 替换目标 .app（先移出旧版备份，移动失败可回滚）
    let backupDir = null;
    if (fs.existsSync(targetPaths.bundleDir)) {
      backupDir = path.join(tempRoot, 'previous.app');
      fs.cpSync(targetPaths.bundleDir, backupDir, { recursive: true });
      fs.rmSync(targetPaths.bundleDir, { recursive: true, force: true });
    }

    try {
      fs.cpSync(stagingPaths.bundleDir, targetPaths.bundleDir, { recursive: true });
      fs.chmodSync(targetPaths.executablePath, 0o755);
    } catch (err) {
      if (backupDir && fs.existsSync(backupDir)) {
        fs.rmSync(targetPaths.bundleDir, { recursive: true, force: true });
        fs.cpSync(backupDir, targetPaths.bundleDir, { recursive: true });
      }
      throw err;
    }

    // 清除隔离属性并刷新 LaunchServices 与 Spotlight 索引
    let spotlightIndexed = false;
    if (registerSystem) {
      spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', targetPaths.bundleDir], {
        stdio: 'ignore',
      });
      if (fs.existsSync(LSREGISTER_PATH)) {
        spawnSync(LSREGISTER_PATH, ['-f', targetPaths.bundleDir], { stdio: 'ignore' });
      }
      if (fs.existsSync('/usr/bin/mdimport')) {
        const mdRes = spawnSync('/usr/bin/mdimport', [targetPaths.bundleDir], {
          encoding: 'utf8',
        });
        spotlightIndexed = mdRes.status === 0;
      }
    }

    return {
      bundleDir: targetPaths.bundleDir,
      name,
      appPath,
      version: LAUNCHER_VERSION,
      iconMode: iconResult.iconMode,
      iconNote: iconResult.note,
      signed,
      spotlightIndexed,
    };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

export function uninstallLauncher({
  name = DEFAULT_LAUNCHER_NAME,
  installDir = getDefaultInstallDir(),
} = {}) {
  const targetPaths = resolveBundlePaths({ name, installDir });
  if (!fs.existsSync(targetPaths.bundleDir)) {
    return { removed: false, reason: 'not-found', bundleDir: targetPaths.bundleDir };
  }
  if (!isManagedLauncherBundle(targetPaths.bundleDir)) {
    throw new Error(
      `拒绝卸载非本工具创建的应用程序: ${targetPaths.bundleDir}`,
    );
  }
  fs.rmSync(targetPaths.bundleDir, { recursive: true, force: true });
  return { removed: true, bundleDir: targetPaths.bundleDir };
}

export function getLauncherStatus({
  name = DEFAULT_LAUNCHER_NAME,
  installDir = getDefaultInstallDir(),
  appPath = DEFAULT_TARGET_APP,
} = {}) {
  const targetPaths = resolveBundlePaths({ name, installDir });
  const installed = fs.existsSync(targetPaths.bundleDir);
  const meta = installed ? readInstalledPlistMetadata(targetPaths.infoPlistPath) : null;
  const managed = installed ? isManagedLauncherBundle(targetPaths.bundleDir) : false;

  let spotlightFound = false;
  if (installed && fs.existsSync('/usr/bin/mdfind')) {
    const query = `kMDItemFSName == "${name}.app"`;
    const mdfindRes = spawnSync('/usr/bin/mdfind', [query], { encoding: 'utf8' });
    if (mdfindRes.status === 0 && mdfindRes.stdout) {
      const normalizedTarget = fs.realpathSync(targetPaths.bundleDir);
      spotlightFound = mdfindRes.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .some((foundPath) => {
          try {
            return fs.realpathSync(foundPath) === normalizedTarget;
          } catch {
            return foundPath === targetPaths.bundleDir;
          }
        });
    }
  }

  const effectiveTargetApp = meta?.AntigravityLauncherTargetApp || appPath;
  const runtime = inspectAntigravityRuntime(effectiveTargetApp);

  return {
    installed,
    managed,
    bundleDir: targetPaths.bundleDir,
    name: meta?.CFBundleDisplayName || name,
    version: meta?.CFBundleShortVersionString || null,
    iconMode: meta?.AntigravityLauncherIconMode || null,
    targetApp: effectiveTargetApp,
    spotlightFound,
    runtime,
  };
}

function printHelp() {
  console.log(`Antigravity Plus 桌面启动器管理脚本

用法:
  node manage.mjs install [选项]     安装或更新 Antigravity Plus.app
  node manage.mjs status  [选项]     查看启动器与当前插件调试端口状态
  node manage.mjs uninstall [选项]   卸载已安装的启动器 .app

选项:
  --name <名称>          自定义应用名（默认: "${DEFAULT_LAUNCHER_NAME}"）
  --install-dir <目录>   安装目录（默认: ~/Applications）
  --app-path <路径>      原版 Antigravity.app 路径（默认: ${DEFAULT_TARGET_APP}）
  --plain-icon           直接复用原版图标，不添加右下角 "+" 角标
  -h, --help             显示此帮助信息
`);
}

function main() {
  if (process.platform !== 'darwin') {
    console.error('此桌面启动器仅支持 macOS。');
    process.exit(1);
  }

  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`参数错误: ${err.message}`);
    process.exit(1);
  }

  if (options.help) {
    printHelp();
    return;
  }

  if (options.command === 'install') {
    const result = installLauncher({
      name: options.name,
      installDir: options.installDir,
      appPath: options.appPath,
      plainIcon: options.plainIcon,
    });
    console.log(`✅ 已安装桌面启动器: ${result.bundleDir}`);
    console.log(`   目标应用: ${result.appPath}`);
    console.log(`   图标样式: ${result.iconMode}（${result.iconNote}）`);
    console.log(`   应用签名: ${result.signed ? 'ad-hoc 已签名' : '未签名'}`);
    console.log(`   Spotlight: ${result.spotlightIndexed ? '已触发索引刷新，可直接 ⌘ + Space 搜索' : '等待系统索引'}`);
    console.log(`   使用提示: 按 ⌘ + Space 输入 "${result.name}" 回车即可带插件静默启动，也可拖入程序坞（Dock）。`);
    return;
  }

  if (options.command === 'uninstall') {
    const result = uninstallLauncher({
      name: options.name,
      installDir: options.installDir,
    });
    if (result.removed) {
      console.log(`✅ 已卸载桌面启动器: ${result.bundleDir}`);
    } else {
      console.log(`未找到已安装的桌面启动器: ${result.bundleDir}`);
    }
    return;
  }

  if (options.command === 'status') {
    const status = getLauncherStatus({
      name: options.name,
      installDir: options.installDir,
      appPath: options.appPath,
    });
    console.log(`启动器路径: ${status.bundleDir}`);
    console.log(`安装状态: ${status.installed ? (status.managed ? `已安装 (v${status.version || '未知'})` : '存在同名非受管应用') : '未安装'}`);
    if (status.installed && status.managed) {
      console.log(`图标样式: ${status.iconMode || '未知'}`);
      console.log(`Spotlight 索引: ${status.spotlightFound ? '已收录（可 ⌘ + Space 搜索）' : '尚未返回命中（刚安装可稍等数秒或重跑 mdimport）'}`);
    }
    console.log(`目标原版应用: ${status.targetApp}（${status.runtime.appInstalled ? '存在' : '未找到'}）`);
    if (status.runtime.running) {
      console.log(
        `当前运行状态: 运行中 (PID ${status.runtime.pid})，插件调试模式: ${status.runtime.hasDebugFlag ? '已开启' : '未开启（可用启动器一键重启连接）'}${status.runtime.debugPort ? `，当前端口 ${status.runtime.debugPort}` : ''}`,
      );
    } else {
      console.log('当前运行状态: 未运行');
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`执行失败: ${err.message}`);
    process.exit(1);
  }
}
