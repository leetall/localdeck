import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getPortSnapshot, killPidTree, processMatchesApp } from './ports.js';

const MAX_LOG_LINES = 500;

const ANSI_REGEX = /(?:\x1B\[[0-?]*[ -/]*[@-~]|\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)|\x1B[@-Z\\-_])/g;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
let gbkDecoder = null;
try {
  gbkDecoder = new TextDecoder('gb18030');
} catch {
  gbkDecoder = null;
}

function decodeChunk(chunk) {
  if (typeof chunk === 'string') return chunk;
  if (!Buffer.isBuffer(chunk) && !(chunk instanceof Uint8Array)) return String(chunk);
  try {
    return utf8Decoder.decode(chunk);
  } catch {
    return gbkDecoder ? gbkDecoder.decode(chunk) : Buffer.from(chunk).toString('utf8');
  }
}

function cleanLogLine(raw) {
  // Strip ANSI escape sequences and non-printable control chars (keep tab)
  let s = String(raw)
    .replace(ANSI_REGEX, '')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '');
  // If carriage-return overwrite occurred within a chunk, keep the final visible segment
  if (s.includes('\r')) {
    const parts = s.split('\r').filter((p) => p.trim().length > 0);
    s = parts.length > 0 ? parts[parts.length - 1] : '';
  }
  return s.trimEnd();
}

export class ProcessManager {
  constructor() {
    /** @type {Map<string, { child: import('node:child_process').ChildProcess, pid: number, startedAt: string, port: number }>} */
    this.running = new Map();
    /** @type {Map<string, Array<{ ts: string, stream: string, text: string }>>} */
    this.logs = new Map();
    /** @type {Map<string, Set<(entry: any) => void>>} */
    this.subscribers = new Map();
  }

  appendLog(appId, stream, chunk) {
    if (!this.logs.has(appId)) this.logs.set(appId, []);
    const buf = this.logs.get(appId);
    const lines = decodeChunk(chunk).replace(/\r\n/g, '\n').split('\n');
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });

    for (const rawLine of lines) {
      const text = cleanLogLine(rawLine);
      if (!text.trim()) continue;
      // Deduplicate consecutive identical noisy progress lines (e.g. webpack/vue-cli)
      const prev = buf[buf.length - 1];
      if (prev && prev.text === text && prev.stream === stream) continue;
      const entry = { ts, stream, text };
      buf.push(entry);
      if (buf.length > MAX_LOG_LINES) buf.shift();
      const subs = this.subscribers.get(appId);
      if (subs) {
        for (const fn of subs) {
          try {
            fn(entry);
          } catch {
            // ignore broken subscriber
          }
        }
      }
    }
  }

  getLogs(appId) {
    return this.logs.get(appId) || [];
  }

  clearLogs(appId) {
    this.logs.set(appId, []);
  }

  subscribeLogs(appId, listener) {
    if (!this.subscribers.has(appId)) this.subscribers.set(appId, new Set());
    this.subscribers.get(appId).add(listener);
    return () => {
      this.subscribers.get(appId)?.delete(listener);
    };
  }

  async getAppRuntimeState(app, portSnapshot) {
    const managed = this.running.get(app.id);
    const listener = portSnapshot.get(Number(app.port)) || null;

    if (managed && managed.child && managed.child.exitCode === null) {
      return {
        status: listener ? 'running' : 'starting',
        managed: true,
        pid: listener?.pid || managed.pid,
        managedPid: managed.pid,
        startedAt: managed.startedAt,
        processName: listener?.name || 'node.exe',
        commandLine: listener?.commandLine || app.command,
      };
    }

    if (listener) {
      const isExpected = processMatchesApp(listener, app);
      return {
        status: isExpected ? 'external' : 'conflict',
        managed: false,
        pid: listener.pid,
        processName: listener.name,
        commandLine: listener.commandLine,
      };
    }

    return {
      status: 'stopped',
      managed: false,
      pid: null,
      processName: null,
      commandLine: null,
    };
  }

  buildLaunchEnv(app, registry = null) {
    const env = { ...process.env };
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
    const prependPaths = [];
    const appliedNotes = [];

    const mergeLayer = (layer, label) => {
      if (!layer || typeof layer !== 'object') return;
      const keys = Object.keys(layer).filter((k) => k && k.trim());
      if (keys.length === 0) return;
      for (const rawKey of keys) {
        const key = rawKey.trim();
        const val = String(layer[rawKey] ?? '');
        if (key.toLowerCase() === 'path') {
          if (val) prependPaths.push(val);
          continue;
        }
        // Replace existing key case-insensitively on Windows
        const existingKey = Object.keys(env).find((k) => k.toLowerCase() === key.toLowerCase());
        if (existingKey && existingKey !== key) delete env[existingKey];
        env[key] = val;

        // Auto-prepend bin dir for common toolchain home variables (e.g. JAVA_HOME, MAVEN_HOME)
        const upper = key.toUpperCase();
        if (['JAVA_HOME', 'MAVEN_HOME', 'M2_HOME', 'GRADLE_HOME', 'NODE_HOME', 'PYTHON_HOME'].includes(upper) && val) {
          const binDir = path.join(val, 'bin');
          if (fs.existsSync(binDir)) {
            prependPaths.push(binDir);
          } else if (fs.existsSync(val)) {
            prependPaths.push(val);
          }
        }
      }
      appliedNotes.push(`${label}(${keys.join(', ')})`);
    };

    if (registry?.globalEnv) {
      mergeLayer(registry.globalEnv, '全局');
    }

    let presetName = '';
    if (app.envPresetId && Array.isArray(registry?.envPresets)) {
      const preset = registry.envPresets.find((p) => p.id === app.envPresetId);
      if (preset) {
        presetName = preset.name;
        mergeLayer(preset.env, `预设:${preset.name}`);
      }
    }

    if (app.env) {
      mergeLayer(app.env, '局部');
    }

    if (prependPaths.length > 0) {
      const currentPath = env[pathKey] || '';
      env[pathKey] = [...prependPaths, currentPath].filter(Boolean).join(path.delimiter);
    }

    env.PORT = String(app.port);
    env.FORCE_COLOR = '0';

    return { env, appliedNotes, presetName };
  }

  async startApp(app, registry = null) {
    if (!fs.existsSync(app.cwd)) {
      throw new Error(`项目目录不存在: ${app.cwd}`);
    }

    const existing = this.running.get(app.id);
    if (existing && existing.child.exitCode === null) {
      return { alreadyRunning: true, pid: existing.pid };
    }

    const snapshot = await getPortSnapshot(true);
    const occupied = snapshot.get(Number(app.port));
    if (occupied) {
      throw new Error(
        `端口 ${app.port} 已被占用 (PID ${occupied.pid} / ${occupied.name})，请先停止占用进程或修改端口`
      );
    }

    const resolvedCmd = String(app.command || '').replace(/\{PORT\}/g, String(app.port));
    const { env, appliedNotes } = this.buildLaunchEnv(app, registry);

    this.appendLog(app.id, 'system', `>>> 启动命令: ${resolvedCmd}`);
    this.appendLog(app.id, 'system', `>>> 工作目录: ${app.cwd}`);
    if (appliedNotes.length > 0) {
      this.appendLog(app.id, 'system', `>>> 环境变量覆盖: ${appliedNotes.join(' -> ')}`);
    }

    const child = spawn(resolvedCmd, {
      cwd: app.cwd,
      shell: true,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env,
    });

    const record = {
      child,
      pid: child.pid,
      startedAt: new Date().toISOString(),
      port: Number(app.port),
    };
    this.running.set(app.id, record);

    child.stdout?.on('data', (d) => this.appendLog(app.id, 'stdout', d));
    child.stderr?.on('data', (d) => this.appendLog(app.id, 'stderr', d));
    child.on('error', (err) => {
      this.appendLog(app.id, 'stderr', `启动失败: ${err.message}`);
    });
    child.on('exit', (code, signal) => {
      this.appendLog(
        app.id,
        'system',
        `>>> 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`
      );
      if (this.running.get(app.id)?.pid === child.pid) {
        this.running.delete(app.id);
      }
    });

    return { alreadyRunning: false, pid: child.pid };
  }

  async stopApp(app) {
    const managed = this.running.get(app.id);
    let stopped = false;

    if (managed) {
      this.appendLog(app.id, 'system', `>>> 正在停止进程树 (PID ${managed.pid})...`);
      await killPidTree(managed.pid);
      this.running.delete(app.id);
      stopped = true;
    }

    const snapshot = await getPortSnapshot(true);
    const listener = snapshot.get(Number(app.port));
    if (listener) {
      this.appendLog(
        app.id,
        'system',
        `>>> 正在释放端口 ${app.port} (PID ${listener.pid} / ${listener.name})...`
      );
      await killPidTree(listener.pid);
      stopped = true;
    }

    return { stopped };
  }

  async restartApp(app, registry = null) {
    await this.stopApp(app);
    await new Promise((r) => setTimeout(r, 400));
    return this.startApp(app, registry);
  }

  async stopAll() {
    const ids = [...this.running.keys()];
    for (const id of ids) {
      const rec = this.running.get(id);
      if (rec?.pid) {
        await killPidTree(rec.pid);
      }
      this.running.delete(id);
    }
  }
}
