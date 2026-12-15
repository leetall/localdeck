import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import {
  HUB_ROOT,
  loadRegistry,
  saveRegistry,
  allocateNextPort,
  findRegistryPortConflicts,
  scanWorkspace,
  slugify,
  uniqueId,
  sanitizeGroups,
  sanitizeEnvMap,
  sanitizeEnvPresets,
} from './lib/registry.js';
import { getPortSnapshot, killPidTree } from './lib/ports.js';
import { ProcessManager } from './lib/process-manager.js';

const pm = new ProcessManager();
const PUBLIC_DIR = path.join(HUB_ROOT, 'public');

let systemEnvCache = { at: 0, data: null };

function probeCommandVersion(cmd, args) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
        if (err) return resolve(null);
        const out = String(stdout || stderr || '').trim().split(/\r?\n/)[0] || '已安装';
        resolve(out.slice(0, 80));
      });
    } catch {
      resolve(null);
    }
  });
}

async function detectSystemEnv() {
  const now = Date.now();
  if (systemEnvCache.data && now - systemEnvCache.at < 60000) {
    return systemEnvCache.data;
  }
  const isWin = process.platform === 'win32';
  const [nodeVer, javaVer, mvnVer, pythonVer] = await Promise.all([
    Promise.resolve(process.version),
    probeCommandVersion('java', ['-version']),
    isWin
      ? probeCommandVersion('cmd.exe', ['/c', 'mvn', '-v'])
      : probeCommandVersion('mvn', ['-v']),
    isWin
      ? probeCommandVersion('python', ['--version'])
      : probeCommandVersion('python3', ['--version']).then((v) => v || probeCommandVersion('python', ['--version'])),
  ]);
  const data = {
    tools: {
      node: nodeVer,
      java: javaVer,
      maven: mvnVer,
      python: pythonVer,
    },
    vars: {
      JAVA_HOME: process.env.JAVA_HOME || '',
      MAVEN_HOME: process.env.MAVEN_HOME || process.env.M2_HOME || '',
      GRADLE_HOME: process.env.GRADLE_HOME || '',
      NODE_ENV: process.env.NODE_ENV || '',
    },
  };
  systemEnvCache = { at: now, data };
  return data;
}

let autoScanTimer = null;
let autoScanState = {
  lastScanAt: null,
  lastAddedCount: 0,
  pendingDiscovered: [],
};

async function runAutoScan() {
  try {
    const registry = loadRegistry();
    if (!registry.autoScan?.enabled) return;
    const snapshot = await getPortSnapshot(false);
    const discovered = scanWorkspace(registry, new Set(snapshot.keys()));
    autoScanState.lastScanAt = new Date().toISOString();

    if (discovered.length > 0 && registry.autoScan.autoImport) {
      registry.apps.push(...discovered);
      saveRegistry(registry);
      autoScanState.lastAddedCount = discovered.length;
      autoScanState.pendingDiscovered = [];
      console.log(`[AutoScan] 自动发现并导入 ${discovered.length} 个新项目: ${discovered.map((d) => `${d.name}(:${d.port})`).join(', ')}`);
    } else {
      autoScanState.lastAddedCount = 0;
      autoScanState.pendingDiscovered = discovered;
    }
  } catch (err) {
    console.error('[AutoScan] 扫描失败:', err?.message || err);
  }
}

function scheduleAutoScan() {
  if (autoScanTimer) clearInterval(autoScanTimer);
  const registry = loadRegistry();
  if (!registry.autoScan?.enabled) return;
  const ms = Math.max(15, Number(registry.autoScan.intervalSeconds) || 60) * 1000;
  autoScanTimer = setInterval(runAutoScan, ms);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('请求体不是合法的 JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function buildStatusPayload(forceSnapshot = false) {
  const registry = loadRegistry();
  const watchedPorts = new Set(registry.apps.map((a) => Number(a.port)));
  watchedPorts.add(Number(registry.hubPort));
  const portSnapshot = await getPortSnapshot(forceSnapshot, watchedPorts);
  const registryConflicts = findRegistryPortConflicts(registry.apps);

  const apps = await Promise.all(
    registry.apps.map(async (app) => {
      const runtime = await pm.getAppRuntimeState(app, portSnapshot);
      const duplicateWith = registryConflicts[app.port]
        ? registryConflicts[app.port].filter((id) => id !== app.id)
        : [];
      return {
        kind: 'frontend',
        ...app,
        exists: fs.existsSync(app.cwd),
        runtime,
        duplicateWith,
      };
    })
  );

  const rangeStart = registry.portRange.start;
  const rangeEnd = registry.portRange.end;
  const busyPorts = new Set(portSnapshot.keys());
  let nextPort = null;
  let nextBackendPort = null;
  try { nextPort = allocateNextPort(registry, busyPorts, 'frontend'); } catch {}
  try { nextBackendPort = allocateNextPort(registry, busyPorts, 'backend'); } catch {}

  const summary = {
    total: apps.length,
    frontendCount: apps.filter((a) => (a.kind || 'frontend') === 'frontend').length,
    backendCount: apps.filter((a) => a.kind === 'backend').length,
    running: apps.filter((a) => a.runtime.status === 'running' || a.runtime.status === 'external').length,
    starting: apps.filter((a) => a.runtime.status === 'starting').length,
    stopped: apps.filter((a) => a.runtime.status === 'stopped').length,
    conflicts: apps.filter((a) => a.runtime.status === 'conflict' || a.duplicateWith.length > 0).length,
    portRange: registry.portRange,
    backendPortRange: registry.backendPortRange,
    hubPort: registry.hubPort,
    nextPort,
    nextBackendPort,
    usedPortsCount: apps.filter((a) => a.port >= rangeStart && a.port <= rangeEnd).length,
    totalPortsCount: rangeEnd - rangeStart + 1,
  };

  return {
    firstRun: registry.scanRoots.length === 0 && registry.apps.length === 0,
    summary,
    apps,
    scanRoots: registry.scanRoots,
    autoScan: registry.autoScan,
    groups: registry.groups,
    envPresets: registry.envPresets.map((p) => ({ id: p.id, name: p.name, description: p.description })),
    globalEnvCount: Object.keys(registry.globalEnv || {}).length,
    autoScanState: {
      lastScanAt: autoScanState.lastScanAt,
      lastAddedCount: autoScanState.lastAddedCount,
      pendingCount: autoScanState.pendingDiscovered.length,
    },
  };
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = reqUrl.pathname;
  const method = req.method || 'GET';

  try {
    // Serve index.html
    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const htmlPath = path.join(PUBLIC_DIR, 'index.html');
      const html = fs.readFileSync(htmlPath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (method === 'GET' && pathname === '/favicon.ico') {
      const icoPath = path.join(HUB_ROOT, 'assets', 'localdeck.ico');
      if (fs.existsSync(icoPath)) {
        res.writeHead(200, { 'Content-Type': 'image/x-icon', 'Cache-Control': 'public, max-age=86400' });
        res.end(fs.readFileSync(icoPath));
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    // GET /api/status
    if (method === 'GET' && pathname === '/api/status') {
      const force = reqUrl.searchParams.get('force') === '1';
      const payload = await buildStatusPayload(force);
      sendJson(res, 200, payload);
      return;
    }

    // GET /api/ports (Global Port Radar)
    if (method === 'GET' && pathname === '/api/ports') {
      const registry = loadRegistry();
      const snapshot = await getPortSnapshot(true);
      const appByPort = new Map();
      for (const app of registry.apps) {
        const p = Number(app.port);
        if (!appByPort.has(p)) appByPort.set(p, []);
        appByPort.get(p).push({ id: app.id, name: app.name, kind: app.kind || 'frontend', framework: app.framework });
      }
      const currentHubPort = Number(process.env.LOCALDECK_PORT || process.env.DEV_HUB_PORT || registry.hubPort || 3099);
      const commonDevPorts = new Set([80, 443, 3000, 3001, 3002, 4000, 4200, 4321, 5000, 5001, 5173, 5174, 5175, 5432, 5500, 6379, 7000, 8000, 8001, 8080, 8081, 8088, 8443, 8501, 8888, 9000, 9090, 9229, 27017]);
      const ports = [];
      for (const [portNum, proc] of snapshot.entries()) {
        const matchedApps = appByPort.get(portNum) || [];
        const isSelf = portNum === currentHubPort || proc.pid === process.pid;
        const isDevPort =
          isSelf ||
          matchedApps.length > 0 ||
          commonDevPorts.has(portNum) ||
          (portNum >= 3000 && portNum <= 9999) ||
          (portNum >= Number(registry.portRange.start) && portNum <= Number(registry.portRange.end)) ||
          (portNum >= Number(registry.backendPortRange.start) && portNum <= Number(registry.backendPortRange.end));
        ports.push({
          port: portNum,
          pid: proc.pid,
          processName: proc.name || 'unknown',
          isSelf,
          isDevPort,
          apps: matchedApps,
        });
      }
      ports.sort((a, b) => a.port - b.port);
      sendJson(res, 200, { total: ports.length, devCount: ports.filter((p) => p.isDevPort).length, ports });
      return;
    }

    // POST /api/ports/:port/kill
    const killPortMatch = pathname.match(/^\/api\/ports\/(\d+)\/kill$/);
    if (method === 'POST' && killPortMatch) {
      const targetPort = Number(killPortMatch[1]);
      const registry = loadRegistry();
      const currentHubPort = Number(process.env.LOCALDECK_PORT || process.env.DEV_HUB_PORT || registry.hubPort || 3099);
      if (targetPort === currentHubPort) {
        sendJson(res, 400, { error: 'Cannot terminate LocalDeck itself' });
        return;
      }
      const snapshot = await getPortSnapshot(true);
      const listener = snapshot.get(targetPort);
      if (!listener) {
        sendJson(res, 404, { error: `Port ${targetPort} is not currently listening` });
        return;
      }
      if (listener.pid === process.pid) {
        sendJson(res, 400, { error: 'Cannot terminate LocalDeck itself' });
        return;
      }
      const killed = await killPidTree(listener.pid);
      sendJson(res, 200, { ok: killed, port: targetPort, pid: listener.pid, processName: listener.name });
      return;
    }

    // GET /api/next-port
    if (method === 'GET' && pathname === '/api/next-port') {
      const registry = loadRegistry();
      const kind = reqUrl.searchParams.get('kind') === 'backend' ? 'backend' : 'frontend';
      const snapshot = await getPortSnapshot(false);
      const nextPort = allocateNextPort(registry, new Set(snapshot.keys()), kind);
      sendJson(res, 200, { port: nextPort, kind, range: kind === 'backend' ? registry.backendPortRange : registry.portRange });
      return;
    }

    // POST /api/apps (create new app)
    if (method === 'POST' && pathname === '/api/apps') {
      const body = await readJsonBody(req);
      const registry = loadRegistry();
      const snapshot = await getPortSnapshot(false);
      const name = String(body.name || '').trim();
      const cwd = String(body.cwd || '').trim();
      const command = String(body.command || '').trim();
      const kind = body.kind === 'backend' ? 'backend' : 'frontend';
      if (!name || !cwd || !command) {
        sendJson(res, 400, { error: '名称、项目路径和启动命令为必填项' });
        return;
      }
      const port = Number(body.port) || allocateNextPort(registry, new Set(snapshot.keys()), kind);
      const id = uniqueId(slugify(body.id || name), registry.apps);
      const app = {
        id,
        name,
        kind,
        description: String(body.description || '').trim(),
        group: String(body.group || '').trim(),
        pinned: body.pinned === true,
        category: String(body.category || (kind === 'backend' ? '后端服务' : 'AI前端')).trim(),
        framework: String(body.framework || (kind === 'backend' ? 'Backend' : 'Web')).trim(),
        cwd,
        port,
        command,
        url: String(body.url || `http://localhost:${port}`).trim(),
        envPresetId: String(body.envPresetId || '').trim(),
        env: sanitizeEnvMap(body.env),
        tags: Array.isArray(body.tags)
          ? body.tags.map((t) => String(t).trim()).filter(Boolean)
          : String(body.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
        notes: String(body.notes || '').trim(),
        createdAt: new Date().toISOString(),
      };
      registry.apps.push(app);
      saveRegistry(registry);
      sendJson(res, 201, { app });
      return;
    }

    // GET /api/settings
    if (method === 'GET' && pathname === '/api/settings') {
      const registry = loadRegistry();
      const systemEnv = await detectSystemEnv();
      sendJson(res, 200, {
        scanRoots: registry.scanRoots,
        autoScan: registry.autoScan,
        portRange: registry.portRange,
        backendPortRange: registry.backendPortRange,
        hubPort: registry.hubPort,
        groups: registry.groups,
        globalEnv: registry.globalEnv,
        envPresets: registry.envPresets,
        systemEnv,
      });
      return;
    }

    // PUT /api/settings
    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const registry = loadRegistry();
      if (Array.isArray(body.scanRoots)) {
        registry.scanRoots = [...new Set(body.scanRoots.map((r) => String(r).trim()).filter(Boolean))];
      }
      if (body.autoScan && typeof body.autoScan === 'object') {
        registry.autoScan = {
          enabled: body.autoScan.enabled === true,
          intervalSeconds: Math.max(15, Number(body.autoScan.intervalSeconds) || 60),
          autoImport: body.autoScan.autoImport !== false,
        };
      }
      if (body.portRange && Number(body.portRange.start) > 0 && Number(body.portRange.end) >= Number(body.portRange.start)) {
        registry.portRange = {
          start: Number(body.portRange.start),
          end: Number(body.portRange.end),
        };
      }
      if (body.backendPortRange && Number(body.backendPortRange.start) > 0 && Number(body.backendPortRange.end) >= Number(body.backendPortRange.start)) {
        registry.backendPortRange = {
          start: Number(body.backendPortRange.start),
          end: Number(body.backendPortRange.end),
        };
      }
      if (Array.isArray(body.groups)) {
        registry.groups = sanitizeGroups(body.groups);
      }
      if (body.globalEnv && typeof body.globalEnv === 'object') {
        registry.globalEnv = sanitizeEnvMap(body.globalEnv);
      }
      if (Array.isArray(body.envPresets)) {
        registry.envPresets = sanitizeEnvPresets(body.envPresets);
      }
      saveRegistry(registry);
      scheduleAutoScan();
      if (registry.autoScan.enabled && body.triggerScan !== false) {
        await runAutoScan();
      }
      sendJson(res, 200, {
        scanRoots: registry.scanRoots,
        autoScan: registry.autoScan,
        portRange: registry.portRange,
        backendPortRange: registry.backendPortRange,
        groups: registry.groups,
        globalEnv: registry.globalEnv,
        envPresets: registry.envPresets,
      });
      return;
    }

    // POST /api/groups/action (batch start/stop a group)
    if (method === 'POST' && pathname === '/api/groups/action') {
      const body = await readJsonBody(req);
      const group = String(body.group || '').trim();
      const action = body.action === 'stop' ? 'stop' : 'start';
      const registry = loadRegistry();
      const targets = registry.apps.filter((a) => {
        if (group === '__pinned__') return a.pinned === true;
        if (group === '__ungrouped__') return !(a.group && a.group.trim());
        return (a.group || '').trim() === group;
      });
      let ok = 0;
      const errors = [];
      for (const app of targets) {
        try {
          if (action === 'start') {
            await pm.startApp(app, registry);
          } else {
            await pm.stopApp(app);
          }
          ok += 1;
        } catch (e) {
          errors.push(`${app.name}: ${e?.message || e}`);
        }
      }
      sendJson(res, 200, { total: targets.length, ok, errors });
      return;
    }

    // POST /api/scan
    if (method === 'POST' && pathname === '/api/scan') {
      const registry = loadRegistry();
      const snapshot = await getPortSnapshot(true);
      const discovered = scanWorkspace(registry, new Set(snapshot.keys()));
      sendJson(res, 200, { discovered });
      return;
    }

    // POST /api/scan/import
    if (method === 'POST' && pathname === '/api/scan/import') {
      const body = await readJsonBody(req);
      const items = Array.isArray(body.apps) ? body.apps : [];
      const registry = loadRegistry();
      const added = [];
      for (const item of items) {
        if (!item?.cwd || !item?.name) continue;
        const id = uniqueId(slugify(item.id || item.name), registry.apps);
        const port = Number(item.port) || allocateNextPort(registry);
        const app = {
          id,
          name: item.name,
          description: item.description || '',
          category: item.category || 'AI前端',
          framework: item.framework || 'Web',
          cwd: item.cwd,
          port,
          command: item.command || `npm run dev -- --port ${port}`,
          url: item.url || `http://localhost:${port}`,
          env: item.env || {},
          tags: item.tags || [],
          notes: item.notes || '',
          createdAt: new Date().toISOString(),
        };
        registry.apps.push(app);
        added.push(app);
      }
      saveRegistry(registry);
      sendJson(res, 200, { added });
      return;
    }

    // App-specific routes: /api/apps/:id/...
    const match = pathname.match(/^\/api\/apps\/([^/]+)(?:\/([^/]+))?$/);
    if (match) {
      const appId = decodeURIComponent(match[1]);
      const action = match[2] || '';
      const registry = loadRegistry();
      const idx = registry.apps.findIndex((a) => a.id === appId);
      if (idx === -1) {
        sendJson(res, 404, { error: `未找到应用: ${appId}` });
        return;
      }
      const app = registry.apps[idx];

      if (method === 'PUT' && !action) {
        const body = await readJsonBody(req);
        const updated = {
          ...app,
          name: body.name !== undefined ? String(body.name).trim() : app.name,
          kind: body.kind === 'backend' ? 'backend' : body.kind === 'frontend' ? 'frontend' : (app.kind || 'frontend'),
          description: body.description !== undefined ? String(body.description).trim() : app.description,
          group: body.group !== undefined ? String(body.group).trim() : (app.group || ''),
          pinned: body.pinned !== undefined ? body.pinned === true : (app.pinned === true),
          category: body.category !== undefined ? String(body.category).trim() : app.category,
          framework: body.framework !== undefined ? String(body.framework).trim() : app.framework,
          cwd: body.cwd !== undefined ? String(body.cwd).trim() : app.cwd,
          port: body.port !== undefined ? Number(body.port) : app.port,
          command: body.command !== undefined ? String(body.command).trim() : app.command,
          url: body.url !== undefined ? String(body.url).trim() : app.url,
          envPresetId: body.envPresetId !== undefined ? String(body.envPresetId).trim() : (app.envPresetId || ''),
          env: body.env !== undefined ? sanitizeEnvMap(body.env) : (app.env || {}),
          notes: body.notes !== undefined ? String(body.notes).trim() : app.notes,
          tags:
            body.tags !== undefined
              ? Array.isArray(body.tags)
                ? body.tags
                : String(body.tags)
                    .split(',')
                    .map((t) => t.trim())
                    .filter(Boolean)
              : app.tags,
        };
        registry.apps[idx] = updated;
        saveRegistry(registry);
        sendJson(res, 200, { app: updated });
        return;
      }

      if (method === 'DELETE' && !action) {
        await pm.stopApp(app);
        registry.apps.splice(idx, 1);
        if (!registry.ignoredPaths.some((p) => p.toLowerCase() === app.cwd.toLowerCase())) {
          registry.ignoredPaths.push(app.cwd);
        }
        saveRegistry(registry);
        sendJson(res, 200, { deleted: appId });
        return;
      }

      if (method === 'POST' && action === 'start') {
        const result = await pm.startApp(app, registry);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && action === 'stop') {
        const result = await pm.stopApp(app);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && action === 'restart') {
        const result = await pm.restartApp(app, registry);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && action === 'open-folder') {
        const targetDir = path.resolve(app.cwd);
        if (!fs.existsSync(targetDir)) {
          sendJson(res, 400, { error: `目录不存在: ${targetDir}` });
          return;
        }
        const opener =
          process.platform === 'win32'
            ? 'explorer.exe'
            : process.platform === 'darwin'
              ? 'open'
              : 'xdg-open';
        const child = spawn(opener, [targetDir], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'DELETE' && action === 'logs') {
        pm.clearLogs(app.id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && action === 'logs') {
        if (reqUrl.searchParams.get('stream') === '1') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          for (const entry of pm.getLogs(app.id)) {
            res.write(`data: ${JSON.stringify(entry)}\n\n`);
          }
          const unsubscribe = pm.subscribeLogs(app.id, (entry) => {
            res.write(`data: ${JSON.stringify(entry)}\n\n`);
          });
          const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
          req.on('close', () => {
            clearInterval(heartbeat);
            unsubscribe();
          });
          return;
        }
        sendJson(res, 200, { logs: pm.getLogs(app.id) });
        return;
      }
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    sendJson(res, 500, { error: err?.message || String(err) });
  }
});

const registry = loadRegistry();
const port = Number(process.env.LOCALDECK_PORT || process.env.DEV_HUB_PORT || registry.hubPort || 3099);

server.listen(port, '127.0.0.1', () => {
  console.log(`\n  LocalDeck 已启动: http://localhost:${port}`);
  console.log(`  端口分配段: Frontend ${registry.portRange.start}-${registry.portRange.end} | Backend ${registry.backendPortRange.start}-${registry.backendPortRange.end}`);
  console.log(`  监控扫描目录: ${registry.scanRoots.length ? registry.scanRoots.join(' | ') : '(首次使用请在面板「系统设置」中添加项目目录)'}`);
  console.log(`  按 Ctrl+C 停止服务\n`);
  runAutoScan();
  scheduleAutoScan();
});

async function shutdown() {
  console.log('\n正在关闭 LocalDeck...');
  await pm.stopAll();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
