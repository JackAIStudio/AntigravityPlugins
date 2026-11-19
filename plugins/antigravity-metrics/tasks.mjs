import { fields } from './proto.mjs';

const PENDING = 1;
const RUNNING = 2;
const DONE = 3;
const CANCELED = 6;
const ERROR = 7;
const WAITING = 9;
const INTERRUPTED = 12;
const ACTIVE_STATUSES = new Set([PENDING, RUNNING, WAITING]);
const TERMINAL_STATUSES = new Set([DONE, CANCELED, ERROR, INTERRUPTED]);
const MAX_COMMAND_CHARS = 600;
const MAX_EXIT_SCAN_BYTES = 256;

const first = (f, k) => f.get(k)?.[0];
const sub = (f, k) => fields(first(f, k) instanceof Uint8Array ? first(f, k) : undefined);
const number = (f, k, fallback = 0) => typeof first(f, k) === 'bigint' ? Number(first(f, k)) : fallback;
const string = (f, k) => first(f, k) instanceof Uint8Array ? Buffer.from(first(f, k)).toString('utf8') : '';

function timestamp(f, k) {
  if (!f.has(k)) return null;
  const time = sub(f, k);
  const seconds = number(time, 1), nanos = number(time, 2);
  if (seconds <= 0 || seconds > 253402300799 || nanos >= 1e9) return null;
  return seconds * 1000 + nanos / 1e6;
}

function parseExitCode(stepPayload) {
  if (!(stepPayload instanceof Uint8Array) || !stepPayload.length) return null;
  try {
    const top = fields(stepPayload);
    const toolResult = sub(sub(top, 140), 2);
    const raw = first(toolResult, 1);
    if (!(raw instanceof Uint8Array) || !raw.length) return null;
    const head = Buffer.from(raw.subarray(0, MAX_EXIT_SCAN_BYTES)).toString('utf8');
    const match = head.match(/Command exited with code (\d+)\./);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

function fallbackTitle(command, toolName) {
  const line = command.split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#')) || '';
  if (line) return line.length > 60 ? `${line.slice(0, 59)}…` : line;
  if (toolName === 'schedule') return '定时任务';
  if (toolName === 'run_command') return '后台命令';
  return toolName || '后台任务';
}

function trimCommand(command) {
  const text = command.trim();
  if (text.length <= MAX_COMMAND_CHARS) return text;
  return `${text.slice(0, MAX_COMMAND_CHARS)}…`;
}

function findTerminalTime(metadata, startedAt) {
  let endedAt = timestamp(metadata, 8);
  if (endedAt !== null) return endedAt;
  for (const value of sub(metadata, 26).get(1) || []) {
    const transition = fields(value);
    const status = number(transition, 1);
    const at = timestamp(transition, 2);
    if (at !== null && TERMINAL_STATUSES.has(status) && (startedAt === null || at >= startedAt)) {
      endedAt = at;
    }
  }
  return endedAt;
}

export function parseBackgroundTask(row) {
  if (!(row.task_details instanceof Uint8Array) || !row.task_details.length) return null;
  const td = fields(row.task_details);
  const md = row.metadata instanceof Uint8Array ? fields(row.metadata) : new Map();

  const id = string(td, 1) || `task-${row.idx}`;
  const rawCommand = string(td, 4);
  const toolName = string(sub(md, 4), 2);
  const title = string(td, 7).trim() || fallbackTitle(rawCommand, toolName);
  const command = trimCommand(rawCommand);
  const isDaemon = number(td, 6) === 1;

  const startedAt = timestamp(md, 32) ?? timestamp(md, 1) ?? timestamp(td, 8);
  const endedAt = findTerminalTime(md, startedAt);
  const hasErrorBlob = row.error_details instanceof Uint8Array && row.error_details.length > 0;
  const exitCode = row.status === DONE ? parseExitCode(row.step_payload) : null;

  let state;
  if (ACTIVE_STATUSES.has(row.status) && endedAt === null) {
    state = 'running';
  } else if (row.status === ERROR || hasErrorBlob || (exitCode !== null && exitCode !== 0)) {
    state = 'error';
  } else if (row.status === CANCELED || row.status === INTERRUPTED) {
    state = 'stopped';
  } else {
    state = 'done';
  }

  return {
    idx: row.idx,
    id,
    title,
    command,
    toolName,
    isDaemon,
    state,
    exitCode,
    startedAt,
    endedAt: state === 'running' ? null : endedAt,
  };
}

export function readBackgroundTasks(db) {
  const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('steps')").all().map(r => r.name));
  if (!cols.has('task_details') || !cols.has('status') || !cols.has('metadata')) return [];
  const hasError = cols.has('error_details');
  const hasPayload = cols.has('step_payload');
  const sql = `SELECT idx, status, metadata, task_details,
    ${hasError ? 'error_details' : 'NULL AS error_details'},
    ${hasPayload ? 'step_payload' : 'NULL AS step_payload'}
    FROM steps WHERE task_details IS NOT NULL ORDER BY idx DESC`;
  const items = [];
  for (const row of db.prepare(sql).iterate()) {
    try {
      const task = parseBackgroundTask(row);
      if (task) items.push(task);
    } catch {
      continue;
    }
  }
  return items;
}

export function summarizeBackgroundTasks(rawTasks = [], now = Date.now()) {
  let running = 0, error = 0, stopped = 0, done = 0;
  let activeSeconds = null;
  const items = rawTasks.map(task => {
    let elapsedSeconds = null;
    if (task.state === 'running') {
      running += 1;
      if (task.startedAt !== null) {
        elapsedSeconds = Math.max(0, (now - task.startedAt) / 1000);
        activeSeconds = activeSeconds === null ? elapsedSeconds : Math.max(activeSeconds, elapsedSeconds);
      }
    } else {
      if (task.state === 'error') error += 1;
      else if (task.state === 'stopped') stopped += 1;
      else done += 1;
      if (task.startedAt !== null && task.endedAt !== null && task.endedAt >= task.startedAt) {
        elapsedSeconds = (task.endedAt - task.startedAt) / 1000;
      }
    }
    return {
      idx: task.idx,
      id: task.id,
      title: task.title,
      command: task.command,
      toolName: task.toolName,
      isDaemon: task.isDaemon,
      state: task.state,
      exitCode: task.exitCode,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      elapsedSeconds,
    };
  });

  // Keep running tasks pinned at the top (newest first), followed by ended tasks (newest first).
  items.sort((a, b) => {
    const aRun = a.state === 'running' ? 1 : 0;
    const bRun = b.state === 'running' ? 1 : 0;
    if (aRun !== bRun) return bRun - aRun;
    return b.idx - a.idx;
  });

  return {
    total: items.length,
    running,
    error,
    stopped,
    done,
    activeSeconds,
    items,
  };
}
