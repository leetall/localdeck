import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  HUB_ROOT,
  loadRegistry,
  saveRegistry,
  allocateNextPort,
  findRegistryPortConflicts,
  scanWorkspace,
} from './lib/registry.js';
import { getPortSnapshot, killPidTree, processMatchesApp } from './lib/ports.js';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

function printHelp() {
  console.log(`
${C.bold}LocalDeck CLI${C.reset} - Zero-dependency local app & port manager

Usage:
  localdeck                 Start LocalDeck server and open desktop app window
  localdeck serve           Run LocalDeck HTTP server in foreground
  localdeck ls / status     List all registered apps, ports, live status & conflicts
  localdeck start <id>      Start an app on its assigned port
  localdeck stop <id>       Stop an app and release its port
  localdeck open <id>       Open app in browser (starts it first if stopped)
  localdeck scan [--add]    Scan workspace roots for projects (--add to auto-import)
  localdeck next-port       Print the next available port
  localdeck ui              Start Web UI in background and open in browser
`);
}

function pad(str, len) {
  const s = String(str ?? '');
  return s.length >= len ? s : s + ' '.repeat(len - s.length);
}

async function cmdList() {
  const registry = loadRegistry();
  const snapshot = await getPortSnapshot(true);
  const conflicts = findRegistryPortConflicts(registry.apps);

  console.log(
    `\n${C.bold}已登记应用 (${registry.apps.length})${C.reset}  ${C.dim}端口池: ${registry.portRange.start}-${registry.portRange.end} | 控制面板: http://localhost:${registry.hubPort}${C.reset}\n`
  );
  console.log(
    `${C.dim}${pad('ID', 24)} ${pad('端口', 7)} ${pad('状态', 14)} ${pad('PID', 8)} 技术栈 & 名称${C.reset}`
  );
  console.log(C.dim + '-'.repeat(86) + C.reset);

  for (const app of registry.apps) {
    const listener = snapshot.get(Number(app.port));
    const hasDup = Boolean(conflicts[app.port]);
    let statusText = `${C.dim}● 已停止${C.reset}`;
    let pidText = '-';

    if (listener) {
      pidText = String(listener.pid);
      if (processMatchesApp(listener, app)) {
        statusText = `${C.green}● 运行中${C.reset}`;
      } else {
        statusText = `${C.red}▲ 端口冲突${C.reset}`;
      }
    }
    if (hasDup) {
      statusText = `${C.red}▲ 登记重复${C.reset}`;
    }

    const existsMark = fs.existsSync(app.cwd) ? '' : ` ${C.yellow}[路径缺失]${C.reset}`;
    console.log(
      `${C.cyan}${pad(app.id, 24)}${C.reset} ${pad(app.port, 7)} ${statusText}      ${pad(pidText, 8)} ${app.name} ${C.dim}(${app.framework})${C.reset}${existsMark}`
    );
  }
  console.log('');
}

async function callHubApi(hubPort, apiPath, method = 'POST') {
  try {
    const res = await fetch(`http://127.0.0.1:${hubPort}${apiPath}`, { method });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    if (err?.cause?.code === 'ECONNREFUSED') return null;
    throw err;
  }
}

async function cmdStart(appId) {
  const registry = loadRegistry();
  const app = registry.apps.find((a) => a.id === appId);
  if (!app) {
    console.error(`${C.red}未找到应用: ${appId}${C.reset}（运行 localdeck ls 查看可用 ID）`);
    process.exit(1);
  }

  // Prefer delegating to running LocalDeck server so logs appear in Web UI
  const hubRes = await callHubApi(registry.hubPort, `/api/apps/${encodeURIComponent(appId)}/start`, 'POST');
  if (hubRes) {
    console.log(`${C.green}已通过 LocalDeck 启动 ${app.name}${C.reset} -> ${app.url} (PID ${hubRes.pid})`);
    return;
  }

  const snapshot = await getPortSnapshot(true);
  const occupied = snapshot.get(Number(app.port));
  if (occupied) {
    console.error(`${C.red}端口 ${app.port} 已被占用 (PID ${occupied.pid} / ${occupied.name})${C.reset}`);
    process.exit(1);
  }

  const child = spawn(app.command, {
    cwd: app.cwd,
    shell: true,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, PORT: String(app.port), ...(app.env || {}) },
  });
  child.unref();
  console.log(`${C.green}已后台启动 ${app.name}${C.reset} -> ${app.url} (PID ${child.pid})`);
}

async function cmdStop(appId) {
  const registry = loadRegistry();
  const app = registry.apps.find((a) => a.id === appId);
  if (!app) {
    console.error(`${C.red}未找到应用: ${appId}${C.reset}`);
    process.exit(1);
  }

  const hubRes = await callHubApi(registry.hubPort, `/api/apps/${encodeURIComponent(appId)}/stop`, 'POST');
  if (hubRes) {
    console.log(`${C.green}已停止 ${app.name}${C.reset} (端口 ${app.port})`);
    return;
  }

  const snapshot = await getPortSnapshot(true);
  const listener = snapshot.get(Number(app.port));
  if (!listener) {
    console.log(`${C.dim}${app.name} (端口 ${app.port}) 当前未运行${C.reset}`);
    return;
  }
  await killPidTree(listener.pid);
  console.log(`${C.green}已停止 ${app.name}${C.reset} 并释放端口 ${app.port} (PID ${listener.pid})`);
}

function openUrl(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true });
  } else {
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
    child.unref();
  }
}

async function cmdOpen(appId) {
  const registry = loadRegistry();
  const app = registry.apps.find((a) => a.id === appId);
  if (!app) {
    console.error(`${C.red}未找到应用: ${appId}${C.reset}`);
    process.exit(1);
  }
  const snapshot = await getPortSnapshot(true);
  if (!snapshot.has(Number(app.port))) {
    await cmdStart(appId);
    await new Promise((r) => setTimeout(r, 1500));
  }
  openUrl(app.url);
  console.log(`${C.cyan}已在浏览器打开:${C.reset} ${app.url}`);
}

async function cmdScan(autoAdd) {
  const registry = loadRegistry();
  const snapshot = await getPortSnapshot(true);
  const discovered = scanWorkspace(registry, new Set(snapshot.keys()));
  if (discovered.length === 0) {
    console.log(`${C.green}未发现新的未登记前端项目。${C.reset}`);
    return;
  }

  console.log(`\n发现 ${discovered.length} 个未登记项目：`);
  for (const app of discovered) {
    console.log(`  - ${C.cyan}${app.id}${C.reset} | 建议端口 ${C.bold}${app.port}${C.reset} | ${app.framework} | ${app.cwd}`);
  }

  if (autoAdd) {
    registry.apps.push(...discovered);
    saveRegistry(registry);
    console.log(`\n${C.green}已自动导入 ${discovered.length} 个项目到 registry.json${C.reset}`);
  } else {
    console.log(`\n运行 ${C.cyan}localdeck scan --add${C.reset} 可一键导入并分配端口。`);
  }
}

async function cmdNextPort() {
  const registry = loadRegistry();
  const snapshot = await getPortSnapshot(true);
  const port = allocateNextPort(registry, new Set(snapshot.keys()));
  console.log(port);
}

async function cmdUi() {
  const registry = loadRegistry();
  const snapshot = await getPortSnapshot(true);
  const url = `http://localhost:${registry.hubPort}`;
  if (snapshot.has(Number(registry.hubPort))) {
    console.log(`${C.green}LocalDeck 已在运行:${C.reset} ${url}`);
    openUrl(url);
    return;
  }
  const child = spawn(process.execPath, [path.join(HUB_ROOT, 'server.js')], {
    cwd: HUB_ROOT,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  await new Promise((r) => setTimeout(r, 700));
  openUrl(url);
  console.log(`${C.green}LocalDeck 已在后台启动:${C.reset} ${url} (PID ${child.pid})`);
}

const [, , cmd, arg1] = process.argv;

try {
  switch (cmd) {
    case undefined:
    case 'ls':
    case 'list':
    case 'status':
      await cmdList();
      break;
    case 'start':
      if (!arg1) {
        console.error('请提供应用 ID，例如: localdeck start my-app');
        process.exit(1);
      }
      await cmdStart(arg1);
      break;
    case 'stop':
      if (!arg1) {
        console.error('请提供应用 ID，例如: localdeck stop my-app');
        process.exit(1);
      }
      await cmdStop(arg1);
      break;
    case 'open':
      if (!arg1) {
        console.error('请提供应用 ID，例如: localdeck open my-app');
        process.exit(1);
      }
      await cmdOpen(arg1);
      break;
    case 'scan':
      await cmdScan(arg1 === '--add');
      break;
    case 'next-port':
      await cmdNextPort();
      break;
    case 'ui':
      await cmdUi();
      break;
    default:
      printHelp();
  }
} catch (err) {
  console.error(`${C.red}错误:${C.reset} ${err?.message || err}`);
  process.exit(1);
}
