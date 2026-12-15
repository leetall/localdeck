<div align="center">

# LocalDeck

**专为 AI 编程（Vibe Coding）时代打造的零依赖本地前后端应用与端口控制台。**

[![CI](https://github.com/leetall/localdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/leetall/localdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![零外部依赖](https://img.shields.io/badge/%E5%A4%96%E9%83%A8%E4%BE%9D%E8%B5%96-0-brightgreen)](#为什么需要-localdeck)
[![支持平台](https://img.shields.io/badge/%E6%94%AF%E6%8C%81%E5%B9%B3%E5%8F%B0-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)](#快速开始)

[English](./README.md) · [简体中文](./README_CN.md)

<br />

![LocalDeck 控制台预览](./assets/preview.png)

</div>

---

## 为什么需要 LocalDeck？

用 **Cursor、GitHub Copilot、Claude Code** 写代码后，很多人电脑里很快会堆出十几、几十个本地小项目，很快就会遇到这些日常痛点：

- **找不到**：上周随手写的 AI 原型放在哪个目录早就忘了；
- **端口打架**：动不动 `3000` / `5173` / `8080` 被占用，不知道是谁在跑；
- **启停麻烦**：前后端要开一堆终端窗口，关掉后还常留僵尸进程占着端口。

**LocalDeck** 提供一个轻量、秒启的本地统一控制面板，**零 npm 外部依赖**（纯 Node.js 原生模块实现），一次扫描即可把散落各处的前后端项目全部管起来。

---

## 核心特性

- **全局端口雷达 & 一键清理**：实时查看本机所有正在监听的 TCP 端口、PID、进程名及对应项目，即使未登记在 LocalDeck 中的僵尸开发服务也能一键释放端口。
- **零外部依赖**：纯 Node.js（`>=18`）原生 ESM 实现，无需 `npm install`，明文源码即下即用。
- **多目录自动扫描**：配置任意数量的项目根目录（如 `D:\projects`、`~/workspace`），自动识别 **Vite / Vue / React / Next.js / Nuxt / Webpack / Node (Express/Nest/Fastify) / Python (FastAPI/Flask/Streamlit) / Java Spring Boot (Maven)**。
- **固定端口防冲突**：前端默认分配 `3100–3299`，后端默认分配 `8100–8299`；实时探测系统监听端口与冲突进程，一键干净清理整棵进程树。
- **暗黑 / 浅色双主题 & 中英文一键切换**：自动跟随浏览器语言，右上角随时切换深色护眼主题与中英文界面。
- **前后端统一管理**：支持自定义分组、置顶收藏、编辑项目名称与简介、按状态/关键字快速筛选。
- **实时流式日志（SSE）**：直接在面板查看各应用实时日志，自动清洗 ANSI 乱码。
- **环境变量预设**：支持全局环境变量、可复用预设（如多版本 JDK / API Key 组合）以及单项目覆盖。
- **独立桌面窗口 + 命令行双模式**：优先以 Chrome / Edge 独立应用窗口启动，也支持全功能 CLI。

---

## 与常见方案对比

| 能力 | **LocalDeck** | PM2 | Docker Compose | 手动多开终端 |
| --- | :---: | :---: | :---: | :---: |
| 零外部依赖 / 一行 `npx` 秒启 | ✅ | ❌ | ❌ | ✅ |
| 自动扫描散落多目录的前后端项目 | ✅ | ❌ | ❌ | ❌ |
| 内置可视化控制台（暗黑/日志/分组） | ✅ | 收费/额外安装 | ❌ | ❌ |
| 全局端口雷达 & 僵尸端口一键强杀 | ✅ | ❌ | ❌ | 手动敲 `netstat`/`lsof` |
| 自动分配互不冲突的固定端口池 | ✅ | 手动维护 | 手动写 YAML | ❌ |
| 零侵入（无需修改原项目任何配置） | ✅ | 需写配置文件 | 需写 Dockerfile | ✅ |

---

## 快速开始

### 方式一：一行命令零安装启动（推荐）

```bash
npx github:leetall/localdeck
```

### 方式二：克隆仓库运行

```bash
git clone https://github.com/leetall/localdeck.git
cd localdeck
npm start
```

> **双击启动**：Windows 可直接双击 `scripts/start-windows.bat`，macOS 可双击 `scripts/start-macos.command`。

首次启动会自动打开 `http://localhost:3099` 并引导添加你的项目根目录，保存后点击「立即扫描」即可批量导入并分配互不冲突的固定端口。

---

## 命令行（CLI）用法

全局安装（`npm i -g localdeck`）或通过 `npx localdeck <命令>` / `node bin/localdeck.js <命令>` 调用：

| 命令 | 说明 |
| --- | --- |
| `localdeck` | 自动拉起服务并以桌面应用窗口打开控制面板 |
| `localdeck serve` | 在前台运行本地管理服务 |
| `localdeck ls` | 查看所有已登记应用、端口、实时运行状态、PID 与冲突检测 |
| `localdeck start <id>` | 使用登记的固定端口启动指定应用 |
| `localdeck stop <id>` | 停止指定应用并释放端口（清理整棵进程树） |
| `localdeck open <id>` | 在浏览器打开指定应用（未运行时自动先启动） |
| `localdeck scan [--add]` | 扫描工作区发现新项目（加 `--add` 自动导入并分配端口） |
| `localdeck next-port` | 输出下一个可用空闲端口 |
| `localdeck ui` | 后台启动服务并在浏览器打开管理面板 |

---

## 配置存储说明

- **源码克隆 / 绿色便携模式**：配置自动保存在项目根目录 `registry.json`（已被 `.gitignore` 忽略，不会泄露本机路径）。
- **`npx` / 全局安装模式**：配置自动保存在 `~/.localdeck/registry.json`，重跑不会丢失数据。
- **自定义目录或端口**：可通过环境变量 `LOCALDECK_HOME` 与 `LOCALDECK_PORT` 覆盖。

配置格式可参考 [`registry.example.json`](./registry.example.json)。

---

## 参与贡献

欢迎提交 Issue 或 PR（例如新增更多语言/框架的自动识别规则），详情见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 开源协议

基于 [MIT](./LICENSE) 协议开源。
