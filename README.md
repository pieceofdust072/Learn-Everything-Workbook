# Learn-Everything（南邮定制版）

> **面向南京邮电大学（NJUPT）的 AI 伴学工作流 + 跨端离线手写刷题本框架**  
> 整合南邮开源题库索引、AI 结构化制本协议、120Hz 手写刷题引擎、Tailscale 私网同步枢纽、离线 PWA 书架与原生 Android 平板客户端。

[![License: MIT](https://img.shields.io/badge/License-MIT-145349.svg)](./LICENSE)
[![Android](https://img.shields.io/badge/Android-API%2026%2B-145349.svg)](./android-app/README.md)
[![Python](https://img.shields.io/badge/Python-3.10%2B%20Zero--Dep-A85A18.svg)](#三快速上手)
[![Offline First](https://img.shields.io/badge/Offline--First-HTML%20%2B%20PWA%20%2B%20App-145349.svg)](#二架构与核心组件)

---

## 一、为什么专门为南邮打造？

南邮工科与理工核心课（模电、信号、大物、数电、电路、物理实验、电工电子实验等）在复习时普遍存在四个痛点：

1. **资料分散且勘误多**：真题回忆卷、老课件、手写笔记散落在各学院仓库和网盘里，印刷笔误与旧大纲超纲题混杂；
2. **重图课程难以整理**：电路图、频谱图、波特图、光路图如果转成纯文字复习，几乎无法直接刷题；
3. **平板刷本地 HTML 体验极差**：Android 系统直接打开本地 HTML 会遇到 `content://` 权限失效、后台杀进程报 `ERR_ACCESS_DENIED`、以及每次更新刷题本覆盖进度与手写笔迹；
4. **校园网多端同步不便**：校园网环境多设备隔离或不安全，传文件繁琐，电脑和平板的做题记录与笔迹割裂。

**Learn-Everything** 将整条链路工程化：通过 AI Agent 遵循标准化学习协议，把多源资料自动转化为**单文件离线交互刷题本**，再通过 **Tailscale 加密私网同步 / 离线 PWA / 原生 Android 平板书架** 完成电脑与平板的无缝闭环刷题。

> **开源边界说明**：本仓库仅开源**完整框架、AI Skill 协议、Studio 引擎脚本与 Android 客户端源码**，不包含任何受版权保护的学校课件、原始真题 PDF 或个人错题记录。成品南邮刷题本可通过作者发布的独立 PWA 站点 / GitHub Releases 获取，或直接用本框架结合你自己的课件与南邮开源题库一键生成。

---

## 二、架构与核心组件

项目采用统一视觉语言 **Pine Green Archival Bookshelf（松绿纸本与木质书架，见 [DESIGN.md](./DESIGN.md)）**，包含四大组件：

```text
Learn-Everything/
├── .agents/skills/learn-everything/    # 1. 南邮 AI 学习与制本工作流 Skill
│   ├── SKILL.md                        #    六阶段协议（画像→寻源勘误→网课对齐→制本→伴学→错题闭环）
│   ├── references/
│   │   ├── njupt-sources.md            #    南邮各学院开源题库索引（NJUPTFreeExams 等）
│   │   ├── course-sources.md           #    网课寻源与 B 站真实分 P 对齐协议
│   │   ├── workbook-html-spec.md       #    零 JS 打底 + Studio 手写刷题本技术规范
│   │   └── workspace-templates.md      #    study-map / error-log / final-review-card 模板
│   └── scripts/
│       ├── studio/                     # 2. 离线手写刷题本 Studio 引擎（studio.js / studio.css）
│       ├── upgrade_workbook_studio.py  #    为静态刷题本无损注入 Studio 120Hz 手写与专注引擎
│       ├── serve_lan_sync.py           # 3. 零依赖 Python Tailscale/LAN 私网双向同步服务
│       ├── lan_state_store.py          #    进度与手写笔迹智能合并、快照存储引擎
│       ├── lan_progress_sync.js        #    PC 浏览器端云同步浮条脚本
│       └── build_pwa_site.py           #    一键构建全量离线缓存 PWA 总书架站点
├── android-app/                        # 4. 原生 Android 平板客户端（Kotlin + WebViewAssetLoader）
├── .github/workflows/
│   └── build-android-apk.yml           #    GitHub Actions 云端自动构建 APK 工作流
├── DESIGN.md                           # 跨端统一设计系统规范（日/夜双模式 + 松绿纸本美学）
└── CONTRIBUTING.md                     # 南邮各学院新增课程与贡献指南
```

### 核心工程特性

| 模块 | 关键能力 |
| :--- | :--- |
| **南邮 AI 伴学 Skill** | 内置 `NJUPTFreeExams` 等十余个南邮开源仓库稀疏检出指南；强制原资料交叉勘误；B 站网课真实分 P 对齐与主动盲区预警；**零容忍配图门禁**（原图高清裁剪 / 国标矢量 SVG）；文末标配两套原创全真模拟卷。 |
| **Studio 离线刷题引擎** | 零 JS 降级也可完整读题与展开 `<details>` 解析；渐进增强支持 **120Hz 手写笔批注画布**（`IndexedDB` 持久化）、草稿纸、专注模式、错题筛选、图片点击放大灯箱、以及**速通本 ↔ 专家本共享进度与笔迹**。 |
| **Tailscale 私网双向同步** | 纯 Python 3 标准库实现（零 `pip` 依赖）；默认仅监听 Tailscale 加密私网与本机（校园网零暴露，可选 `--allow-lan`）；支持**自动发现新课程刷题本**、双向 Gzip 压缩、SHA-256 增量下发、进度与手写图层智能合并。 |
| **原生 Android 平板 App** | 通过 `WebViewAssetLoader` 映射到永久 HTTPS 域，彻底告别 `content://` 丢进度与后台杀进程报错；3:4 精装书封与木质书架弹出动画；Frame-0 零闪烁日夜同步；SAF 原生完整备份导入导出。 |
| **全量离线 PWA 生成器** | 一键将任意本地课程刷题本打包为带 Service Worker 离线缓存与原生 PNG/SVG 图标的静态 PWA 书架，可直接部署至 Cloudflare Pages 或 GitHub Pages。 |

### 已实战验证的南邮课程模式

本框架已在实际备考中完整验证以下南邮工科课程（含「考前速通本 + Mastery 专家本」双版本进度与笔迹互通）：

- **模拟电子线路 A**（速通版 + 专家版）
- **信号与系统 A**（速通版 + 专家版）
- **大学物理（下）**（速通版 + 专家版）
- **大学物理实验（下）**（速通版）
- **电工电子基础实验 A**（速通版）

> 任何南邮其他学院课程（高数、线代、概率论、数电、电路、数据结构、操作系统、计网、电磁场、通信原理等）均可按同一协议直接生成，并被同步服务与 PWA 脚本**自动发现**。

---

## 三、快速上手

### 1. 环境准备

- **电脑端**：Python 3.10+（**零第三方依赖**，直接运行内置脚本即可）
- **AI 伴学制本**：任意支持 Agent Skill 工作流的工具（如 Antigravity / Claude Code / Cursor 等），打开本仓库根目录即可自动加载 `.agents/skills/learn-everything/SKILL.md`
- **平板端（可选）**：
  - 安装原生 Android 客户端（见下方或 [android-app/README.md](./android-app/README.md)），或使用平板浏览器安装 PWA；
  - 推荐使用 [Tailscale](https://tailscale.com/) 组私人加密网络实现校园网跨 Wi-Fi 一键同步。

### 2. 用 AI 为一门南邮课程生成离线刷题本

克隆仓库后，在工作区中直接向你的 AI Agent 发起对话，例如：

> 「帮我用 learn-everything 复习南邮《数字电子技术》，我还有 5 天考试，先做速通刷题本，资料我放进 `digital-electronics/materials/` 了（也可以帮我查一下 NJUPTFreeExams）。」

Agent 会按 `SKILL.md` 自动执行：
1. 在根目录创建 `<course-slug>/`（如 `digital-electronics/`）；
2. 提取题库、执行原资料勘误、对齐 B 站网课分 P 并输出 `study-map.md`；
3. 生成独立命名的 `<课程简称>-速通刷题本.html`（或 `专家刷题本.html`），并可运行 `upgrade_workbook_studio.py` 注入最新 Studio 手写引擎：

```bash
python .agents/skills/learn-everything/scripts/upgrade_workbook_studio.py <course-slug>/<课程>-速通刷题本.html
```

### 3. 启动电脑 ↔ 平板私网同步服务

在仓库根目录运行（会自动发现所有 `<course-slug>/*.html` 刷题本）：

```bash
# 默认模式：仅监听 Tailscale 加密私网与本机（推荐，校园网零暴露）
python .agents/skills/learn-everything/scripts/serve_lan_sync.py

# 如不使用 Tailscale，可在受信家庭/热点局域网中启用局域网模式：
python .agents/skills/learn-everything/scripts/serve_lan_sync.py --allow-lan
```

启动后：
- **电脑浏览器刷题**：访问 `http://127.0.0.1:8765/` 即可打开电脑端书架，并与平板双向同步进度与笔迹；
- **Android 平板同步**：在 App 右上角点击 **⚙**，填入终端打印的 `http://100.x.x.x:8765`（或局域网 IP），点击 **↻ 同步** 即可完成增量拉取与双向同步。

### 4. 获取 Android 平板安装包（`.apk`）

无需本地安装 Android Studio，Fork 本仓库后即可通过 GitHub Actions 云端一键构建：
1. 进入仓库 **Actions** → 选择 **Build Android Workbook APK** → 点击 **Run workflow**；
2. 构建完成后下载 Artifacts 中的 `LearnEverything-Workbook-debug-apk`，安装至平板即可。

详细说明（含本地构建、持久化签名配置）见 [android-app/README.md](./android-app/README.md)。

### 5. 一键构建个人离线 PWA 书架

```bash
# 自动发现仓库内所有课程刷题本并输出至 pwa-site/
python .agents/skills/learn-everything/scripts/build_pwa_site.py

# 或显式指定要打包的刷题本文件
python .agents/skills/learn-everything/scripts/build_pwa_site.py --workbooks digital-electronics/数电-速通刷题本.html
```

生成的 `pwa-site/` 目录可直接部署到 **Cloudflare Pages** 或 **GitHub Pages**，具体步骤会自动生成在 `pwa-site/DEPLOY.md` 中。

---

## 四、常见问题与安全约定

- **为什么新建课程目录后不需要改代码就能同步？**  
  `serve_lan_sync.py` 与 `build_pwa_site.py` 均内置自动发现逻辑：只要你的刷题本位于一级课程目录（如 `<course-slug>/<课程>-速通刷题本.html`）且包含标准 `.card[data-qid]` 与 `localStorage KEY`，就会自动出现在同步清单与 PWA 书架中。
- **速通本与专家本如何共享进度和手写笔迹？**  
  同一门课的速通本与专家本只需保持相同的 `localStorage KEY` 与重合题目的 `data-qid`，在电脑、PWA 和 Android App 中即可自动互通做题进度与 `IndexedDB` 笔迹。
- **校园网安全吗？**  
  `serve_lan_sync.py` 默认强制 **Tailscale-only 模式**，拒绝非本机与非 Tailscale CGNAT 网段（`100.64.0.0/10`）的一切连接，避免刷题本与同步接口暴露在校园公共局域网中。

---

## 五、参与贡献与鸣谢

欢迎南邮各学院同学一起完善这套开源学习基础设施！你可以贡献：
- 新的南邮学院开源题库索引（更新 `njupt-sources.md`）
- Studio 手写画板、离线排版与无障碍体验优化
- Android 平板客户端交互与同步性能优化
- 更多课程模板与验证脚本

请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 了解规范与版权边界。

### 鸣谢

- 感谢 [NJUPTFreeExams](https://github.com/NJUPTFreeExams) 以及所有南邮开源课程资料仓库维护者多年来的薪火相传。
- 感谢在 B 站无私分享高质量理工科课程的各位高校教师与 UP 主。

---

## License

本项目采用 [MIT License](./LICENSE) 开源。
