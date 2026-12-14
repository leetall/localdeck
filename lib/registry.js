import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HUB_ROOT = path.resolve(__dirname, '..');

function resolveDataDir() {
  if (process.env.LOCALDECK_HOME) {
    return path.resolve(process.env.LOCALDECK_HOME);
  }
  const localRegistry = path.join(HUB_ROOT, 'registry.json');
  if (fs.existsSync(localRegistry)) {
    return HUB_ROOT;
  }
  const inNodeModules = HUB_ROOT.split(path.sep).includes('node_modules');
  if (inNodeModules) {
    return path.join(os.homedir(), '.localdeck');
  }
  return HUB_ROOT;
}

export const DATA_DIR = resolveDataDir();
export const REGISTRY_PATH = path.join(DATA_DIR, 'registry.json');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.vscode',
  '.idea',
  '.github',
  '.venv',
  'dist',
  'build',
  'target',
  'release',
  '_chat_history',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  'cursor-data',
  'edge-pdf-profile',
  'pdfout',
  '__pycache__',
  'venv',
]);

export const DEFAULT_GROUPS = ['AI 应用', '传统业务', '原型与工具'];

export function sanitizeGroups(list) {
  if (!Array.isArray(list)) return [...DEFAULT_GROUPS];
  const out = [...new Set(list.map((g) => String(g || '').trim()).filter(Boolean))];
  return out.length > 0 ? out : [...DEFAULT_GROUPS];
}

export function sanitizeEnvMap(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input)) {
    const key = String(k || '').trim();
    if (!key) continue;
    out[key] = v === undefined || v === null ? '' : String(v);
  }
  return out;
}

export function sanitizeEnvPresets(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim();
    if (!name) continue;
    let id = String(item.id || slugify(name)).trim();
    if (!id) id = `preset-${result.length + 1}`;
    while (seen.has(id)) id = `${id}-2`;
    seen.add(id);
    result.push({
      id,
      name,
      description: String(item.description || '').trim(),
      env: sanitizeEnvMap(item.env),
    });
  }
  return result;
}

export function loadRegistry() {
  if (!fs.existsSync(REGISTRY_PATH)) {
    const initial = {
      version: 1,
      hubPort: 3099,
      firstRun: true,
      portRange: { start: 3100, end: 3299 },
      backendPortRange: { start: 8100, end: 8299 },
      scanRoots: [],
      ignoredPaths: [],
      autoScan: { enabled: false, intervalSeconds: 60, autoImport: true },
      groups: [...DEFAULT_GROUPS],
      globalEnv: {},
      envPresets: [],
      apps: [],
    };
    saveRegistry(initial);
    return initial;
  }
  const raw = fs.readFileSync(REGISTRY_PATH, 'utf8').replace(/^\uFEFF/, '');
  const data = JSON.parse(raw);
  data.apps = Array.isArray(data.apps) ? data.apps : [];
  data.portRange = data.portRange || { start: 3100, end: 3299 };
  data.backendPortRange = data.backendPortRange || { start: 8100, end: 8299 };
  data.hubPort = Number(data.hubPort) || 3099;
  data.scanRoots = Array.isArray(data.scanRoots) ? data.scanRoots : [];
  data.ignoredPaths = Array.isArray(data.ignoredPaths) ? data.ignoredPaths : [];
  data.autoScan = {
    enabled: data.autoScan?.enabled === true,
    intervalSeconds: Math.max(15, Number(data.autoScan?.intervalSeconds) || 60),
    autoImport: data.autoScan?.autoImport !== false,
  };
  data.groups = sanitizeGroups(data.groups);
  data.globalEnv = sanitizeEnvMap(data.globalEnv);
  data.envPresets = sanitizeEnvPresets(data.envPresets);
  return data;
}

export function saveRegistry(data) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const json = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(REGISTRY_PATH, json, 'utf8');
}

export function normalizePath(p) {
  return path.resolve(p).toLowerCase();
}

export function slugify(input) {
  const base = String(input || 'app')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'app';
}

export function uniqueId(baseId, apps) {
  const existing = new Set(apps.map((a) => a.id));
  if (!existing.has(baseId)) return baseId;
  let i = 2;
  while (existing.has(`${baseId}-${i}`)) i += 1;
  return `${baseId}-${i}`;
}

export function allocateNextPort(registry, busyPorts = new Set(), kind = 'frontend') {
  const used = new Set(registry.apps.map((a) => Number(a.port)));
  used.add(Number(registry.hubPort));
  for (const p of busyPorts) used.add(Number(p));

  const range = kind === 'backend'
    ? (registry.backendPortRange || { start: 8100, end: 8299 })
    : (registry.portRange || { start: 3100, end: 3299 });
  const start = Number(range.start) || (kind === 'backend' ? 8100 : 3100);
  const end = Number(range.end) || (kind === 'backend' ? 8299 : 3299);
  for (let port = start; port <= end; port += 1) {
    if (!used.has(port)) return port;
  }
  throw new Error(`端口段 ${start}-${end} 已全部用完，请在设置中扩大端口范围`);
}

export function findRegistryPortConflicts(apps) {
  const byPort = new Map();
  for (const app of apps) {
    const port = Number(app.port);
    if (!port) continue;
    if (!byPort.has(port)) byPort.set(port, []);
    byPort.get(port).push(app.id);
  }
  const conflicts = {};
  for (const [port, ids] of byPort.entries()) {
    if (ids.length > 1) conflicts[port] = ids;
  }
  return conflicts;
}

function detectFrameworkAndCommand(pkg, port) {
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const scripts = pkg.scripts || {};

  if (deps.vite || String(scripts.dev || '').includes('vite')) {
    const ui = deps.react ? 'React' : deps.vue ? 'Vue' : deps.svelte ? 'Svelte' : 'Web';
    return {
      framework: `Vite + ${ui}`,
      command: `npm run dev -- --port ${port} --strictPort`,
      tags: ['vite', ui.toLowerCase()],
      isFrontend: true,
    };
  }
  if (deps.next || String(scripts.dev || '').includes('next')) {
    return {
      framework: 'Next.js',
      command: `npm run dev -- -p ${port}`,
      tags: ['nextjs', 'react'],
      isFrontend: true,
    };
  }
  if (deps.nuxt || String(scripts.dev || '').includes('nuxt')) {
    return {
      framework: 'Nuxt',
      command: `npm run dev -- --port ${port}`,
      tags: ['nuxt', 'vue'],
      isFrontend: true,
    };
  }
  if (deps['@vue/cli-service'] || String(scripts.serve || '').includes('vue-cli-service')) {
    return {
      framework: 'Vue CLI',
      command: `npm run serve -- --port ${port}`,
      tags: ['vue', 'vue-cli'],
      isFrontend: true,
    };
  }
  if (deps['webpack-dev-server'] || String(scripts.dev || '').includes('webpack-dev-server')) {
    return {
      framework: 'Webpack',
      command: `npm run dev -- --port ${port}`,
      tags: ['webpack'],
      isFrontend: true,
    };
  }
  if (deps.astro) {
    return {
      framework: 'Astro',
      command: `npm run dev -- --port ${port}`,
      tags: ['astro'],
      isFrontend: true,
    };
  }
  if (deps['react-scripts']) {
    return {
      framework: 'Create React App',
      command: `npm start`,
      env: { PORT: String(port) },
      tags: ['react', 'cra'],
      isFrontend: true,
    };
  }

  const hasWebDeps = Boolean(deps.react || deps.vue || deps.svelte || deps.echarts || deps.tailwindcss);
  const devScript = scripts.dev ? 'dev' : scripts.serve ? 'serve' : scripts.start ? 'start' : null;
  if (hasWebDeps && devScript) {
    return {
      kind: 'frontend',
      framework: 'Node Frontend',
      command: `npm run ${devScript}`,
      env: { PORT: String(port) },
      tags: ['frontend'],
      isApp: true,
    };
  }

  // Node.js Backend detection (Express / Fastify / Koa / NestJS / Hono)
  const hasNodeBackend = Boolean(
    deps.express || deps.fastify || deps.koa || deps['@nestjs/core'] || deps.hono
  );
  if (hasNodeBackend && devScript) {
    const fw = deps['@nestjs/core']
      ? 'NestJS'
      : deps.fastify
        ? 'Fastify'
        : deps.hono
          ? 'Hono'
          : deps.koa
            ? 'Koa'
            : 'Express';
    return {
      kind: 'backend',
      framework: `Node + ${fw}`,
      command: `npm run ${devScript}`,
      env: { PORT: String(port) },
      tags: ['backend', 'node', fw.toLowerCase()],
      isApp: true,
    };
  }

  return { isApp: false };
}

function detectNonNodeBackend(dir, entries) {
  const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name.toLowerCase()));

  const isWin = process.platform === 'win32';
  const pyCmd = isWin ? 'python' : 'python3';

  // Spring Boot (Maven)
  if (names.has('pom.xml')) {
    try {
      const pom = fs.readFileSync(path.join(dir, 'pom.xml'), 'utf8');
      if (pom.includes('spring-boot-starter-web') || pom.includes('spring-boot-starter-webflux')) {
        const mvnBin = isWin
          ? (names.has('mvnw.cmd') ? 'mvnw.cmd' : 'mvn')
          : (names.has('mvnw') ? './mvnw' : 'mvn');
        const cmd = `${mvnBin} spring-boot:run -Dspring-boot.run.arguments=--server.port={PORT}`;
        return {
          kind: 'backend',
          framework: 'Spring Boot (Java)',
          command: cmd,
          env: { SERVER_PORT: '{PORT}' },
          tags: ['backend', 'java', 'spring-boot'],
          description: 'Spring Boot Java 后端服务',
        };
      }
    } catch {}
  }

  // Python FastAPI / Flask / Streamlit
  if (names.has('requirements.txt') || names.has('pyproject.toml')) {
    try {
      const reqFile = names.has('requirements.txt') ? 'requirements.txt' : 'pyproject.toml';
      const content = fs.readFileSync(path.join(dir, reqFile), 'utf8').toLowerCase();
      const entryPy = names.has('main.py') ? 'main' : names.has('app.py') ? 'app' : names.has('server.py') ? 'server' : null;
      if (entryPy && (content.includes('fastapi') || content.includes('uvicorn'))) {
        return {
          kind: 'backend',
          framework: 'Python + FastAPI',
          command: `${pyCmd} -m uvicorn ${entryPy}:app --host 127.0.0.1 --port {PORT} --reload`,
          env: { PORT: '{PORT}' },
          tags: ['backend', 'python', 'fastapi'],
          description: 'Python FastAPI 后端服务',
        };
      }
      if (entryPy && content.includes('flask')) {
        return {
          kind: 'backend',
          framework: 'Python + Flask',
          command: `${pyCmd} -m flask --app ${entryPy} run --port {PORT}`,
          env: { PORT: '{PORT}' },
          tags: ['backend', 'python', 'flask'],
          description: 'Python Flask 后端服务',
        };
      }
      if (entryPy && content.includes('streamlit')) {
        return {
          kind: 'frontend',
          framework: 'Python + Streamlit',
          command: `${pyCmd} -m streamlit run ${entryPy}.py --server.port {PORT}`,
          env: {},
          tags: ['ai', 'python', 'streamlit'],
          description: 'Python Streamlit AI 应用',
        };
      }
    } catch {}
  }

  return null;
}

function walkForApps(dir, depth, maxDepth, found) {
  if (depth > maxDepth) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  const folderName = path.basename(dir);
  const parentName = path.basename(path.dirname(dir));
  const genericNames = new Set(['frontend', 'web', 'client', 'backend', 'server', 'api']);

  const hasPkg = entries.some((e) => e.isFile() && e.name === 'package.json');
  if (hasPkg) {
    try {
      const pkgPath = path.join(dir, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
      const info = detectFrameworkAndCommand(pkg, '{PORT}');
      if (info.isFrontend || info.isApp) {
        const kind = info.kind || 'frontend';
        const displayName = genericNames.has(folderName.toLowerCase())
          ? `${parentName}${kind === 'backend' ? ' (后端)' : ''}`
          : folderName;
        found.push({
          suggestedId: slugify(kind === 'backend' && genericNames.has(folderName.toLowerCase()) ? `${parentName}-backend` : displayName),
          name: displayName,
          kind,
          description: pkg.description || `${info.framework} 本地${kind === 'backend' ? '后端服务' : '前端项目'}`,
          category: kind === 'backend' ? '后端服务' : 'AI前端',
          framework: info.framework,
          cwd: dir,
          commandTemplate: info.command,
          env: info.env || {},
          tags: info.tags || [],
        });
        return;
      }
    } catch {
      // ignore malformed package.json
    }
  } else {
    const backendInfo = detectNonNodeBackend(dir, entries);
    if (backendInfo) {
      const displayName = genericNames.has(folderName.toLowerCase())
        ? `${parentName} (后端)`
        : `${folderName} (后端)`;
      found.push({
        suggestedId: slugify(genericNames.has(folderName.toLowerCase()) ? `${parentName}-backend` : `${folderName}-backend`),
        name: displayName,
        kind: backendInfo.kind,
        description: backendInfo.description,
        category: backendInfo.kind === 'backend' ? '后端服务' : 'AI前端',
        framework: backendInfo.framework,
        cwd: dir,
        commandTemplate: backendInfo.command,
        env: backendInfo.env || {},
        tags: backendInfo.tags || [],
      });
      return;
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
    walkForApps(path.join(dir, entry.name), depth + 1, maxDepth, found);
  }
}

export function scanWorkspace(registry, busyPorts = new Set()) {
  const knownPaths = new Set([
    ...registry.apps.map((a) => normalizePath(a.cwd)),
    ...(registry.ignoredPaths || []).map((p) => normalizePath(p)),
  ]);
  const candidates = [];

  for (const root of registry.scanRoots) {
    if (!fs.existsSync(root)) continue;
    walkForApps(root, 0, 3, candidates);
  }

  const tempApps = [...registry.apps];
  const discovered = [];
  for (const item of candidates) {
    if (knownPaths.has(normalizePath(item.cwd))) continue;
    const kind = item.kind || 'frontend';
    const id = uniqueId(item.suggestedId, tempApps);
    const port = allocateNextPort({ ...registry, apps: tempApps }, busyPorts, kind);
    const command = item.commandTemplate.replaceAll('{PORT}', String(port));
    const env = {};
    for (const [k, v] of Object.entries(item.env || {})) {
      env[k] = String(v).replaceAll('{PORT}', String(port));
    }
    const app = {
      id,
      name: item.name,
      kind,
      description: item.description,
      category: item.category,
      framework: item.framework,
      cwd: item.cwd,
      port,
      command,
      url: `http://localhost:${port}`,
      env,
      tags: item.tags || [],
      notes: '',
      createdAt: new Date().toISOString(),
    };
    tempApps.push(app);
    discovered.push(app);
  }

  return discovered;
}
