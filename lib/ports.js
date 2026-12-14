import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';

let snapshotCache = { ts: 0, data: new Map(), inFlight: null };
const CACHE_TTL_MS = 4000;
const pidInfoCache = new Map();
const PID_TTL_MS = 15000;

/**
 * Fast native listening port probe:
 * - Windows: `netstat -ano -p tcp`
 * - macOS/Linux: `lsof -nP -iTCP -sTCP:LISTEN`
 */
async function getListeningPorts() {
  const portToPid = new Map();

  if (IS_WIN) {
    const { stdout } = await execFileAsync('netstat', ['-ano', '-p', 'tcp'], {
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('TCP')) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 5 || parts[3] !== 'LISTENING') continue;
      const pid = Number(parts[4]);
      if (!pid) continue;
      const localAddr = parts[1];
      const lastColon = localAddr.lastIndexOf(':');
      if (lastColon === -1) continue;
      const port = Number(localAddr.slice(lastColon + 1));
      if (Number.isInteger(port) && port > 0 && !portToPid.has(port)) {
        portToPid.set(port, pid);
      }
    }
    return portToPid;
  }

  try {
    const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], {
      timeout: 4000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const now = Date.now();
    for (const line of stdout.split(/\r?\n/).slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 9) continue;
      const comm = parts[0];
      const pid = Number(parts[1]);
      if (!pid) continue;
      // Find token like "*:3100" or "127.0.0.1:8100" before "(LISTEN)"
      const addrToken = parts.find((p) => /:\d+$/.test(p));
      if (!addrToken) continue;
      const port = Number(addrToken.slice(addrToken.lastIndexOf(':') + 1));
      if (Number.isInteger(port) && port > 0 && !portToPid.has(port)) {
        portToPid.set(port, pid);
        pidInfoCache.set(pid, { ts: now, info: { pid, name: comm, commandLine: '' } });
      }
    }
  } catch {
    // lsof unavailable or no listeners
  }
  return portToPid;
}

/**
 * Fast process name lookup:
 * - Windows: `tasklist /FO CSV /NH`
 * - macOS/Linux: `ps -o pid=,comm= -p ...`
 */
async function getProcessNamesFast(pids) {
  const now = Date.now();
  const missing = [];
  const result = new Map();

  for (const pid of new Set(pids)) {
    const cached = pidInfoCache.get(pid);
    if (cached && now - cached.ts < PID_TTL_MS) {
      result.set(pid, cached.info);
    } else if (pid > 0) {
      missing.push(pid);
    }
  }

  if (missing.length === 0) return result;

  try {
    if (IS_WIN) {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], {
        windowsHide: true,
        timeout: 3000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const wanted = new Set(missing);
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.startsWith('"')) continue;
        const cols = line.split('","');
        if (cols.length < 2) continue;
        const name = cols[0].replace(/^"/, '');
        const pid = Number(cols[1].replace(/"$/, ''));
        if (wanted.has(pid)) {
          const info = { pid, name, commandLine: '' };
          pidInfoCache.set(pid, { ts: now, info });
          result.set(pid, info);
        }
      }
    } else {
      const { stdout } = await execFileAsync('ps', ['-o', 'pid=,comm=', '-p', missing.join(',')], {
        timeout: 3000,
      });
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (!m) continue;
        const pid = Number(m[1]);
        const name = m[2].trim().split('/').pop();
        const info = { pid, name, commandLine: '' };
        pidInfoCache.set(pid, { ts: now, info });
        result.set(pid, info);
      }
    }
  } catch {
    // fallback silently
  }

  for (const pid of missing) {
    if (!result.has(pid)) {
      result.set(pid, { pid, name: 'unknown', commandLine: '' });
    }
  }
  return result;
}

export async function getPortSnapshot(force = false, watchedPorts = null) {
  const now = Date.now();
  if (!force && now - snapshotCache.ts < CACHE_TTL_MS && snapshotCache.data.size > 0) {
    return snapshotCache.data;
  }
  if (snapshotCache.inFlight) {
    return snapshotCache.inFlight;
  }

  snapshotCache.inFlight = (async () => {
    try {
      const portToPid = await getListeningPorts();
      const pidsToLookup = [];
      for (const [port, pid] of portToPid.entries()) {
        if (!watchedPorts || watchedPorts.has(port)) {
          pidsToLookup.push(pid);
        }
      }
      const details = pidsToLookup.length > 0 ? await getProcessNamesFast(pidsToLookup) : new Map();

      const result = new Map();
      for (const [port, pid] of portToPid.entries()) {
        const proc = details.get(pid) || { pid, name: 'running', commandLine: '' };
        result.set(port, proc);
      }
      snapshotCache = { ts: Date.now(), data: result, inFlight: null };
      return result;
    } finally {
      snapshotCache.inFlight = null;
    }
  })();

  return snapshotCache.inFlight;
}

async function collectDescendantPids(rootPid) {
  const all = [];
  const queue = [rootPid];
  while (queue.length > 0) {
    const cur = queue.shift();
    try {
      const { stdout } = await execFileAsync('pgrep', ['-P', String(cur)], { timeout: 2000 });
      for (const line of stdout.split(/\r?\n/)) {
        const childPid = Number(line.trim());
        if (childPid > 0 && !all.includes(childPid)) {
          all.push(childPid);
          queue.push(childPid);
        }
      }
    } catch {
      // no children
    }
  }
  return all;
}

export async function killPidTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    if (IS_WIN) {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 8000,
      });
    } else {
      const descendants = await collectDescendantPids(pid);
      const targets = [...descendants.reverse(), pid];
      // Try process group first (for detached children), then individual PIDs
      try { process.kill(-pid, 'SIGTERM'); } catch {}
      for (const p of targets) {
        try { process.kill(p, 'SIGTERM'); } catch {}
      }
      await new Promise((r) => setTimeout(r, 250));
      try { process.kill(-pid, 'SIGKILL'); } catch {}
      for (const p of targets) {
        try { process.kill(p, 'SIGKILL'); } catch {}
      }
    }
    snapshotCache.ts = 0;
    pidInfoCache.delete(pid);
    return true;
  } catch {
    return false;
  }
}

export function processMatchesApp(proc, app) {
  if (!proc) return false;
  const name = (proc.name || '').toLowerCase();
  const kind = app.kind || 'frontend';
  const fw = (app.framework || '').toLowerCase();

  if (kind === 'backend') {
    if (fw.includes('java') || fw.includes('spring')) return name.includes('java');
    if (fw.includes('python') || fw.includes('fastapi') || fw.includes('flask')) return name.includes('python');
    return name.includes('node') || name.includes('python') || name.includes('java') || name.includes('go') || name.includes('deno') || name.includes('bun');
  }
  return name.includes('node') || name.includes('deno') || name.includes('bun') || name.includes('python');
}
