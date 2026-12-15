<div align="center">

# LocalDeck

**Zero-dependency local app & port manager for the Vibe Coding era.**

[![CI](https://github.com/leetall/localdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/leetall/localdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies: 0](https://img.shields.io/badge/Dependencies-0-brightgreen)](#why-localdeck)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)](#quick-start)

[English](./README.md) · [简体中文](./README_CN.md)

<br />

![LocalDeck Dashboard (Dark Mode)](./assets/preview-en-dark.png)

</div>

---

## Why LocalDeck?

If you build prototypes with **Cursor, GitHub Copilot, Claude Code, or Windsurf**, your machine probably has 10–30 local projects scattered across folders. Every week you hit the same friction:

- *"Where did I put that AI demo I built last Tuesday?"*
- *"Why is port `3000` / `5173` already occupied? Which zombie process is holding it?"*
- *"I have to open 3 terminals just to start the frontend and backend together."*

**LocalDeck** gives you one lightweight, native-feeling control deck for all your local frontend & backend apps — with **zero npm dependencies** (pure Node.js built-ins).

---

## Key Features

- **Global Port Radar & One-Click Kill** — Inspect every live TCP listening port on your machine (PID, process name, matched app) and terminate stray/zombie dev servers in one click — even projects not registered in LocalDeck.
- **Zero External Dependencies** — Pure Node.js (`>=18`) ESM. No `node_modules` bloat, instant startup, fully auditable plaintext source.
- **Multi-Root Auto Discovery** — Point LocalDeck at one or more workspace folders (`~/projects`, `D:\workspace`, etc.) to auto-detect **Vite, React, Vue, Next.js, Nuxt, Webpack, Express/Nest/Fastify, Python (FastAPI/Flask/Streamlit), and Java Spring Boot (Maven)**.
- **Smart Port Allocation & Conflict Detection** — Automatically assigns dedicated non-overlapping ports (default: `3100–3299` for frontends, `8100–8299` for backends), probes live system TCP listeners, detects duplicate/external port conflicts, and kills process trees cleanly.
- **Dark / Light Mode & Bilingual UI (EN / 中文)** — Automatic browser language detection with one-click Dark/Light theme and English/Chinese UI switching.
- **Frontend + Backend Unified Control** — Manage, group, pin, search, edit metadata, and start/stop both frontend and backend services from one UI.
- **Live Streaming Logs (SSE)** — Watch real-time ANSI-cleaned logs per app right in the dashboard.
- **Environment Variable Presets** — Define global env vars, reusable presets (e.g., Java 17 / Java 21, API keys), and per-app overrides.
- **Desktop App Mode + Full CLI** — Opens as a standalone frameless app window (Chrome/Edge `--app` mode) or drives everything from your terminal.

---

## How Does LocalDeck Compare?

| Capability | **LocalDeck** | PM2 | Docker Compose | Manual Terminals |
| --- | :---: | :---: | :---: | :---: |
| Zero npm dependencies / instant `npx` | ✅ | ❌ | ❌ | ✅ |
| Auto-discover scattered workspace repos | ✅ | ❌ | ❌ | ❌ |
| Built-in Web UI (Dark/Light + Logs) | ✅ | Paid / Separate | ❌ | ❌ |
| Global Port Radar & zombie port killer | ✅ | ❌ | ❌ | Manual `lsof`/`netstat` |
| Dedicated fixed port pool (`3100+` / `8100+`) | ✅ | Manual | Manual YAML | ❌ |
| No per-project config file required | ✅ | Needs `ecosystem.config` | Needs `Dockerfile` + YAML | ✅ |

---

## Quick Start

### Option 1: Run directly with `npx` (No install needed)

```bash
npx github:leetall/localdeck
```

### Option 2: Clone and run locally

```bash
git clone https://github.com/leetall/localdeck.git
cd localdeck
npm start
```

> **Windows / macOS Double-Click:** You can also double-click `scripts/start-windows.bat` (Windows) or `scripts/start-macos.command` (macOS).

On first launch, LocalDeck opens on `http://localhost:3099` and prompts you to add your project root folders. Click **Scan** to discover all projects and assign conflict-free ports.

---

## CLI Reference

Install globally (`npm i -g localdeck`) or run via `npx localdeck <command>` / `node bin/localdeck.js <command>`:

| Command | Description |
| --- | --- |
| `localdeck` | Start server (if needed) and open the desktop app window |
| `localdeck serve` | Run the HTTP server in the foreground |
| `localdeck ls` | List all registered apps, ports, live status, PIDs, and conflicts |
| `localdeck start <id>` | Start an app on its assigned fixed port |
| `localdeck stop <id>` | Stop an app and release its port (kills full process tree) |
| `localdeck open <id>` | Open app in browser (auto-starts if stopped) |
| `localdeck scan [--add]` | Scan workspace roots for new projects (`--add` imports automatically) |
| `localdeck next-port` | Print the next available port from the pool |
| `localdeck ui` | Start Web UI in background and open in browser |

---

## Configuration & Storage

- **Portable / Git Clone mode:** Stores configuration in `./registry.json` (git-ignored).
- **`npx` / Global install mode:** Stores configuration in `~/.localdeck/registry.json` so your app list persists across runs.
- **Custom location / port:** Set `LOCALDECK_HOME=/custom/dir` or `LOCALDECK_PORT=4099`.

See [`registry.example.json`](./registry.example.json) for the schema.

---

## Cross-Platform Support

| Capability | Windows | macOS | Linux |
| --- | :---: | :---: | :---: |
| Live TCP Port Probing | `netstat` | `lsof` | `lsof` |
| Process Name Lookup | `tasklist` | `ps` | `ps` |
| Full Process Tree Kill | `taskkill /T /F` | `pgrep` + `kill` | `pgrep` + `kill` |
| Desktop App Window | Chrome / Edge `--app` | Chrome / Edge `--app` | Chrome / Chromium `--app` |

---

## Contributing

Contributions, bug reports, and framework-detector PRs are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) © LocalDeck Contributors
