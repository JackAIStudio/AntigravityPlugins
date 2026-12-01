import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  buildLaunchScript,
  cleanupStaleScripts,
  isSupported,
  openInTerminal,
  pickLocalDirectory,
  readConfig,
  resolveDirectoryFromUri,
  shellQuote,
  validateLocalDirectory,
} from './terminal.mjs';

test('isSupported validates minimum Antigravity version >= 2.32.0', () => {
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.33.1'), true);
  assert.equal(isSupported('3.0.0-beta.1'), true);
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('1.99.0'), false);
  assert.equal(isSupported(''), false);
});

test('resolveDirectoryFromUri decodes local file URIs and rejects non-local schemes', () => {
  assert.equal(resolveDirectoryFromUri('file:///Users/demo/Projects/demo-notes'), '/Users/demo/Projects/demo-notes');
  assert.equal(
    resolveDirectoryFromUri('file:///Users/demo/Projects/my%20app/%E9%A1%B9%E7%9B%AE'),
    '/Users/demo/Projects/my app/项目',
  );
  assert.equal(resolveDirectoryFromUri('/Users/demo/Projects/demo-notes/'), '/Users/demo/Projects/demo-notes');
  assert.equal(resolveDirectoryFromUri('vscode-remote://ssh-remote+host/work'), '');
  assert.equal(resolveDirectoryFromUri('https://example.com/repo'), '');
  assert.equal(resolveDirectoryFromUri('relative/path'), '');
  assert.equal(resolveDirectoryFromUri('/tmp/bad\0path'), '');
});

test('validateLocalDirectory and pickLocalDirectory accept only existing local directories', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-term-validate-'));
  try {
    const dir = path.join(root, 'repo dir');
    const file = path.join(root, 'note.txt');
    fs.mkdirSync(dir);
    fs.writeFileSync(file, 'hello');

    const expected = fs.realpathSync(dir);
    assert.equal(validateLocalDirectory(pathToFileURL(dir).href), expected);
    assert.equal(validateLocalDirectory(file), '');
    assert.equal(validateLocalDirectory(path.join(root, 'missing')), '');
    assert.equal(
      pickLocalDirectory(['https://cloud.example/repo', file, pathToFileURL(dir).href]),
      expected,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildLaunchScript safely handles quotes/spaces/unicode, runs git status in git repos, and self-cleans', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-term-script-'));
  try {
    // 1. Tricky directory name containing single quotes, spaces, dollar signs, and CJK characters.
    const trickyName = `jack's $TEST 项目`;
    const repoDir = path.join(root, trickyName);
    fs.mkdirSync(repoDir);
    const init = spawnSync('/usr/bin/git', ['init', '-q'], { cwd: repoDir, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    fs.writeFileSync(path.join(repoDir, 'pending-demo.txt'), 'untracked\n');

    const scriptPath = path.join(root, 'open-test-1.command');
    const script = buildLaunchScript({ dir: repoDir, scriptPath, runGitStatus: true });
    assert.ok(script.includes(shellQuote(repoDir)));
    fs.writeFileSync(scriptPath, script, { mode: 0o700 });

    const run = spawnSync('/bin/sh', [scriptPath], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/usr/bin/true', TEST: 'INJECTED' },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(fs.existsSync(scriptPath), false, 'temporary launch script should self-delete');
    assert.match(run.stdout, /\$ git status/);
    assert.match(run.stdout, /pending-demo\.txt/);
    assert.doesNotMatch(run.stdout, /INJECTED/);

    // 2. Non-git directory should not print git errors.
    const plainDir = path.join(root, 'plain folder');
    fs.mkdirSync(plainDir);
    const scriptPath2 = path.join(root, 'open-test-2.command');
    fs.writeFileSync(scriptPath2, buildLaunchScript({ dir: plainDir, scriptPath: scriptPath2, runGitStatus: true }), { mode: 0o700 });
    const run2 = spawnSync('/bin/sh', [scriptPath2], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/usr/bin/true' },
    });
    assert.equal(run2.status, 0, run2.stderr);
    assert.equal(fs.existsSync(scriptPath2), false);
    assert.equal(run2.stderr, '');
    assert.doesNotMatch(run2.stdout, /\$ git status/);

    // 3. runGitStatus: false skips git status even inside a git repo.
    const scriptPath3 = path.join(root, 'open-test-3.command');
    fs.writeFileSync(scriptPath3, buildLaunchScript({ dir: repoDir, scriptPath: scriptPath3, runGitStatus: false }), { mode: 0o700 });
    const run3 = spawnSync('/bin/sh', [scriptPath3], {
      encoding: 'utf8',
      env: { ...process.env, SHELL: '/usr/bin/true' },
    });
    assert.equal(run3.status, 0, run3.stderr);
    assert.doesNotMatch(run3.stdout, /\$ git status/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanupStaleScripts removes only expired launch scripts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-term-clean-'));
  try {
    const oldFile = path.join(root, 'open-11111111-1111-1111-1111-111111111111.command');
    const freshFile = path.join(root, 'open-22222222-2222-2222-2222-222222222222.command');
    const otherFile = path.join(root, 'keep.txt');
    fs.writeFileSync(oldFile, '#!/bin/sh\n');
    fs.writeFileSync(freshFile, '#!/bin/sh\n');
    fs.writeFileSync(otherFile, 'keep');

    const now = Date.now();
    const past = new Date(now - 20 * 60 * 1000);
    fs.utimesSync(oldFile, past, past);
    fs.utimesSync(otherFile, past, past);

    const removed = cleanupStaleScripts(root, { maxAgeMs: 10 * 60 * 1000, now });
    assert.equal(removed, 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(freshFile), true);
    assert.equal(fs.existsSync(otherFile), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readConfig falls back cleanly and parses overrides', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-term-cfg-'));
  try {
    const cfg = path.join(root, 'config.json');
    assert.deepEqual(readConfig(cfg), { terminalApp: 'Terminal', runGitStatus: true });
    fs.writeFileSync(cfg, JSON.stringify({ terminalApp: 'iTerm', runGitStatus: false }));
    assert.deepEqual(readConfig(cfg), { terminalApp: 'iTerm', runGitStatus: false });
    fs.writeFileSync(cfg, '{invalid');
    assert.deepEqual(readConfig(cfg), { terminalApp: 'Terminal', runGitStatus: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('openInTerminal launches via /usr/bin/open and cleans up on spawn failure', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-term-open-'));
  try {
    const projectDir = path.join(root, 'demo');
    const launchDir = path.join(root, 'launch');
    fs.mkdirSync(projectDir);

    let captured = null;
    const okSpawner = (cmd, args) => {
      captured = { cmd, args };
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => child.emit('close', 0));
      return child;
    };

    const res = await openInTerminal([pathToFileURL(projectDir).href], {
      launchDir,
      terminalApp: 'Terminal',
      runGitStatus: true,
      spawner: okSpawner,
    });
    assert.equal(res.dir, fs.realpathSync(projectDir));
    assert.equal(captured.cmd, '/usr/bin/open');
    assert.deepEqual(captured.args.slice(0, 2), ['-a', 'Terminal']);
    assert.equal(captured.args[2], res.scriptPath);
    assert.equal(fs.existsSync(res.scriptPath), true);

    const failSpawner = () => {
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => {
        child.stderr.emit('data', 'Unable to find application');
        child.emit('close', 1);
      });
      return child;
    };

    await assert.rejects(
      () => openInTerminal([projectDir], { launchDir, terminalApp: 'MissingTerm', spawner: failSpawner }),
      /Unable to find application/,
    );
    // Only the successful script from earlier should remain in launchDir.
    assert.equal(fs.readdirSync(launchDir).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
