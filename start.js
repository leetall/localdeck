import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, REGISTRY_PATH } from './lib/registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let hubPort = Number(process.env.LOCALDECK_PORT || 0) || 3099;
if (!process.env.LOCALDECK_PORT && fs.existsSync(REGISTRY_PATH)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
    if (cfg.hubPort) hubPort = Number(cfg.hubPort) || 3099;
  } catch {}
}

const url = `http://localhost:${hubPort}`;

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    socket.setTimeout(300);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function ensureServer() {
  if (await isPortOpen(hubPort)) return true;

  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    cwd: __dirname,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 150));
    if (await isPortOpen(hubPort)) return true;
  }
  return false;
}

function findBrowser() {
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pfx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || '';
    const candidates = [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pfx86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    return candidates.find((p) => p && fs.existsSync(p)) || null;
  }

  if (process.platform === 'darwin') {
    const home = process.env.HOME || '';
    const candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(home, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      path.join(home, 'Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'),
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    return candidates.find((p) => p && fs.existsSync(p)) || null;
  }

  const linuxCandidates = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return linuxCandidates.find((p) => fs.existsSync(p)) || null;
}

function openWindow() {
  const browser = findBrowser();
  if (browser) {
    const isEdge = /msedge|microsoft edge/i.test(browser);
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const profileDir = path.join(DATA_DIR, isEdge ? '.app-profile' : '.app-profile-chrome');
    const child = spawn(
      browser,
      [`--app=${url}`, '--window-size=1380,880', `--user-data-dir=${profileDir}`],
      { detached: true, stdio: 'ignore' }
    );
    child.unref();
    return;
  }
  // Fallback to default system browser
  if (process.platform === 'win32') {
    const opener = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    opener.unref();
  } else {
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const opener = spawn(cmd, [url], { detached: true, stdio: 'ignore' });
    opener.unref();
  }
}

const ready = await ensureServer();
if (!ready) {
  console.error(`[LocalDeck] 服务未能在端口 ${hubPort} 启动，请运行 node server.js 查看报错。`);
  process.exit(1);
}

openWindow();
console.log(`[LocalDeck] 已打开管理面板: ${url}`);
