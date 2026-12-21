# 贡献指南（Contributing to Learn-Everything）

欢迎南邮各学院（通院、电光、计软网安、自动化、物联、理学院、材院等）以及所有热爱高效学习的同学参与共建！

---

## 一、你可以贡献什么？

1. **完善南邮开源资料索引**：补充各学院优质开源题库、实验指南、复习仓库到 `.agents/skills/learn-everything/references/njupt-sources.md`。
2. **改进 AI 学习与制本协议**：优化 `.agents/skills/learn-everything/SKILL.md` 及 `references/` 中的出题、勘误、配图门禁、网课对齐流程。
3. **升级 Studio 离线刷题引擎**：改进 `.agents/skills/learn-everything/scripts/studio/` 的 120Hz 手写画板、键盘/触控笔交互、无障碍或排版细节。
4. **增强同步与构建工具链**：优化 `serve_lan_sync.py`、`lan_state_store.py`、`build_pwa_site.py` 的性能与跨平台兼容性。
5. **完善 Android 平板客户端**：改进 `android-app/` 的手写体验、平板适配、书架动效与同步体验。

---

## 二、版权与隐私红线（提交 PR 前必看）

为保证本开源仓库健康、合规、可持续维护，请严格遵守以下底线：

- **严禁提交受版权保护的原始课件、教材扫描件、历年试卷原图/PDF**：本地原始资料请统一放在 `<course-slug>/materials/` 下（已由 `.gitignore` 全局忽略）。
- **严禁提交个人隐私信息**：不要在代码、文档或配置文件中硬编码个人 Tailscale IP、局域网 IP、本机绝对路径（如 `C:\Users\...`）、个人账号 Token、个人 B 站收藏夹链接或 Android 签名密钥（`*.keystore` / `*.jks`）。
- **严禁提交个人学习状态与错题记录**：`sync_state/`、`*/error-log.md`、`.agents/memory/` 均属于本地个人数据，请保持在忽略列表内。

---

## 三、如何为南邮新课程接入自动发现？

如果你想用本框架为自己的新课程（如《数据结构》《数字电子技术》《高等数学》等）生成刷题本，并让同步服务与 PWA 脚本自动识别，只需遵循以下目录与命名约定：

```text
<course-slug>/                    # 一级目录，英文小写短横线命名，如 data-structures/
├── materials/                    # 原始课件与题库（本地只读，Git 自动忽略）
├── study-map.md                  # 知识地图与原资料勘误表
├── final-review-card.md          # 考前 10 分钟救命卡
├── 数据结构-速通刷题本.html         # 推荐先做速通版（文件名含“速通”）
└── 数据结构-专家刷题本.html         # 再按需补全专家版（文件名含“专家”）
```

满足以下 3 点即可被 `serve_lan_sync.py` 与 `build_pwa_site.py` **零配置自动发现**：

1. 题卡 DOM 使用标准 `.card[data-qid="..."]` 结构；
2. 刷题本脚本内定义了唯一的 `localStorage` 键（例如 `const KEY = 'njupt_ds_workbook_v1';`）；
3. 若同一门课同时存在「速通版」与「专家版」，让两者共享相同的 `KEY` 和重合题目的 `data-qid`，即可实现跨版本进度与手写笔迹互通。

> 更多 HTML 技术细节请查阅 `.agents/skills/learn-everything/references/workbook-html-spec.md`。

---

## 四、本地开发与提交前自检

### 1. 设计规范

任何涉及 UI（Android App、Studio 刷题页、PC 同步面板、PWA 书架）的改动，请遵循根目录 [DESIGN.md](./DESIGN.md) 中的视觉与色板规范（松绿纸本与木质书架美学，保持日夜双模式一致，禁止引入外部 CDN 字体/脚本）。

### 2. Python 脚本检查

确保所有脚本保持 **Python 3.10+ 纯标准库零依赖**：

```bash
python -m py_compile .agents/skills/learn-everything/scripts/*.py
```

### 3. Android 客户端检查

在 `android-app/` 目录下执行（需 JDK 17）：

```bash
cd android-app
gradle assembleDebug
```

### 4. 提交前隐私检查

提交 PR 前，建议确认变更中不包含硬编码 IP、本机路径或大体积二进制文件：

```bash
git status
git diff --stat
```

感谢你为南邮开源学习生态添砖加瓦！
