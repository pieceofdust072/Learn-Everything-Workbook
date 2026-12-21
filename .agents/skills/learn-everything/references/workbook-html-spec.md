# Offline Workbook HTML Specification (`<topic-slug>-workbook.html`)

本规范确保每次生成的 `<topic-slug>/<topic-slug>-workbook.html` **一次交付即用、零返工**，在桌面浏览器、Android/iPad 平板本地浏览器（含 `content://`、`file://` 拦截 JS 环境）及打印场景下均可完美运行，并在支持 JS 的浏览器中自动持久化学习进度。

> **文件命名铁律**：每门课的离线刷题本必须用中文按课程与版本单独命名，区分 **专家版（Mastery）** 与 **速通版（Crash）**——格式为 `<课程简称>-专家刷题本.html` / `<课程简称>-速通刷题本.html`（如 `模电A-专家刷题本.html`、`模电A-速通刷题本.html`、`信号与系统A-专家刷题本.html`、`大学物理下-专家刷题本.html`），**严禁再生成裸文件名 `workbook.html`**，防止多门课传到平板/手机下载目录后撞名或分不清版本。

---

## 1. 硬性技术约束（不可妥协）

1. **零 JavaScript 强依赖打底 + 可安全失效的渐进增强**：
   - 严禁使用 `<script>` 注入题目、控制排序或展开答案；**在完全禁用或移除 `<script>` 时，页面必须保留 100% 的题目、路径切换、速查卡、勾选框、筛选（现代浏览器原生 `:has()`）与答案解析功能**。
   - 内置轻量原生 JS 渐进增强引擎（约 90～120 行，零外部依赖），在支持 JS 的浏览器中自动激活：
     - **本地自动保存（`localStorage`）**：持久化每道题的「`✅ 已做完`（`done`）」与「`⭐ 错题/待二刷`（`wrong`）」状态、上次停留在哪道题（`lastQid`）、以及当前学习路径与筛选模式；
     - **旧浏览器兼容兜底**：同步维护卡片 `.is-done` / `.is-wrong` 与容器筛选类，确保不支持 CSS `:has()` 的旧版平板 WebView 也能正常使用「仅看未做 / 已做完 / 仅看错题」筛选；
     - **一键回到上次位置（`📍 回到上次位置`）**：记录用户最近勾选、翻看答案或点击的题卡，下次打开一键平滑滚动并短暂高亮该题卡；
     - **防丢进度与跨设备同步（`📤 导出/导入进度`）**：使用页面内联折叠面板（禁止依赖易被平板 WebView 拦截的 `window.prompt()`），支持一键复制紧凑进度码、下载 `.json` 备份、以及粘贴进度码/导入恢复；若检测到 `localStorage` 被 `content://` 临时阅读器拦截，自动弹出温和提示引导用户改用常规浏览器或退出前导出进度码。
   - **平板手写批注 & 错因复盘增强引擎（`scripts/upgrade_workbook_studio.py`）**：对任意合规刷题本可幂等一键注入（零 JS 时完全安全降级）：
     - 每题三层隔离画布：① 题干/电路图直接透明批注（归一化坐标，展开答案与横竖屏旋转均不漂移）、② 独立可展开点阵/方格草稿板、③ 勾选 `⭐ 错题` 自动展开的「错因标签 + 文字提醒 + 手写批注板」；
     - 面向高刷平板手写笔（如一加平板 + 一加手写笔 120Hz/144Hz）的 `getCoalescedEvents()` 压感贝塞尔增量绘制、荧光笔正片叠底无接头重影、对象级橡皮擦、笔触/手指分离防误触、`IntersectionObserver` 懒挂载、`content-visibility: auto` 高帧滚动与日间暖纸/夜间护眼双主题；
     - 笔迹存入独立 `IndexedDB`（共享同 `KEY` 自动同步），并在 `#sync-panel` 提供「导出/导入含手写与错因完整备份（`.json`）」。
2. **原生折叠自测答案**：
   - 使用 HTML5 原生 `<details class="answer-box"><summary>👀 做完点此核对答案与解析</summary>...</details>`。
   - 默认闭合，点击单题即展开，避免每做一题切回对话消耗额度。
3. **单份 DOM + 纯 CSS 多路径重排（避免文件翻倍）**：
   - 当存在多套学习顺序（如“按网课分 P 顺序” vs “按教材/考纲顺序”）时，日常刷题区的所有题卡仅在 DOM 中保留**一份**，放在 `display: flex; flex-direction: column;` 容器内。
   - 顶部用隐藏的 `<input type="radio" name="path" id="path-a" checked>` 配合 CSS `order` 属性重排卡片顺序，文件体积减半且零 JS 依赖！
   - 文末两套原创模拟卷放在日常 `.deck` **之外**的独立 `<section id="mock-exams">` 区域，保持卷面题号顺序恒定，不被日常路径切换打乱。
4. **【硬红线】纯静态数学公式 & 全量高清配图（严禁文字拓扑替代配图）**：
   - 切勿依赖外部 CDN（如 Google Fonts、MathJax/KaTeX CDN），离线或平板本地打开会加载失败；数学表达式直接使用规范 Unicode 数学符号 + HTML `<sup>`/`<sub>` + `.frac` 样式，并用教材级数学衬线字体栈（`"Cambria Math", "STIX Two Math", "Times New Roman", Georgia, serif`）渲染。
   - **绝对禁止纯文字拓扑**：严禁出现「纯文字电路拓扑」「纯文字还原」等用文字口述替代插图的偷懒做法。
   - **先抽原图，找不到再自制矢量图**：
     1. 原资料（PDF / DOCX / PPT / 扫描图）含图的题，必须先用 `PyMuPDF` + `PIL` / `zipfile` 精准裁剪提取纯题图（剔除答案与白边，源图常规宽 `440–760px` 兼顾高分屏清晰度与体积，严禁输出 `< 240px` 宽的模糊缩略图），以 Base64 内联 PNG（`<figure class="pdf-fig"><img src="data:image/png;base64,..."></figure>`）嵌入，并拼图目视核验；
     2. 原资料确实无图（原创模拟卷、考纲补齐题、或原图极糊无法辨认）时，必须用标准专业矢量符号（电路图须用真实国标/IEC 元件符号，严禁方框写字；`<svg>` 须具备 `viewBox` 且不写死超宽像素，避免手机端溢出和与 `.fig-box` 套双层边框）绘制内联 SVG，并经无头浏览器截图核验无遮挡。
   - **【图片可读性黄金尺寸规范（不要太大，也不要太小）】**：
     - **采样清晰度与 CSS 显示尺寸解耦**：高 DPI 裁剪图（如 `680×640px`）是为了在视网膜屏/放大后不糊，**严禁**放任其按 1:1 CSS 像素撑满整屏高度；同时避免过度压缩导致坐标刻度、角标或四选一子图看不清。
     - **分级自适应尺寸护栏**：
       - 常规单图（`.pdf-fig img`、`.pdf-fig svg`、`.fig-box svg`）：`max-width: min(100%, 460px); max-height: 320px;`（窄屏手机 `≤ 640px` 下 `max-height: 280px`），保持 `width: auto; height: auto; object-fit: contain;`（SVG 则 `width: 100%; height: auto;` 配合自然 `max-width`）；
       - 宽幅图 / 四选一图组 / 横长装置图（给 `<figure>` 或 `.fig-box` 附加 `.fig-wide`，如宽高比 `≥ 2.0` 或含多个并排子图）：放宽至 `max-width: min(100%, 580px); max-height: 360px;`（手机端 `max-height: 300px`）；
       - 外框收敛为紧凑居中白底图板（`width: fit-content; max-width: 100%; margin: 12px auto 14px;`），视觉比例贴近纸质教材插图，不留大面积空洞白边；
       - 若原图原生偏小（宽 `< 300px`），优先用更高 DPI 重抽而非强行 CSS 过度拉伸发糊。
     - **点击放大高清灯箱（渐进增强）**：支持 JS 时点击任意题图（`<img>` 或 `<svg>`）弹出全屏灯箱预览（支持点击背景 / 关闭按钮 / `Esc` 退出），方便手机与平板细看微小角标；禁用 JS 时内联展示尺寸依然清晰舒适。
   - **答案画图题必配内联 SVG 参考图 & 跨页子图完整性**：凡题干要求「画波形图 / 画电压传输特性 / 画交直流负载线 / 画波特图 / 画小信号等效电路 / 补全电路极性或连线」的题目，必须在 `<details class="answer-box">` 折叠答案区内附带精准、高对比度的纯静态内联矢量 `<svg>` 参考图（`.ans-fig`）；同时若原题在 PDF 中跨页包含多幅子图（如 图(a) 在 P10、图(b) 在 P11），必须核对全部子图无缺漏。
   - **版本迭代进度兼容铁律**：对已启用本地进度追踪的刷题本做补图、勘误或加题迭代时，**严禁变更既有 `localStorage` 存储键名（`KEY`）与既有题卡的 `data-qid`**，确保同路径覆盖自动继承旧进度；若因重命名或平板 `content://` 隔离导致浏览器切换存储域，可通过顶部「同步码导出/导入」1 秒无损迁移。
   - **交付前强制脚本阻断门禁**：必须扫描全部题卡，确认含「如图所示 / 如下图 / 题图 / 见图 / 电路拓扑 / 电路图 / 波形图 / 频谱图 / 特性曲线 / 波特图 / 模拟图 / 框图」却缺 `<img>/<svg>` 的题卡数严格为 **`0`**，同时验证全部图片满足可读性尺寸与分辨率护栏，否则不得交付。
5. **护眼纸感学术视觉设计规范（Editorial Paper Theme）**：
   - **背景与层次**：使用护眼暖纸底色 `#f5f2eb` 搭配极细工程笔记点阵底纹（`radial-gradient(rgba(120, 110, 95, 0.16) 1px, transparent 1px)`，`22px × 22px`）；题卡采用柔和象牙白 `#fffdf9`、暖石边框 `#e6dfd3` 与轻纸张阴影 `0 2px 10px rgba(45, 38, 28, 0.045)`，兼顾白底原版电路图自然融入与长时间护眼阅读。
   - **克制学术配色（严禁 AI 紫与刺眼荧光色）**：主色采用深墨松绿 `#1b5e54`（浅底 `#e8f3f0`），强调/模拟卷采用暖赭石 `#b45309`（浅底 `#fdf3e3`），完成态采用森林绿 `#236b43`，错题态采用朱砂红 `#b42318`，正文墨色采用暖深炭 `#262420`（副文 `#6b655b`）。
   - **离线精排版字体栈**：
     - 标题（`h1, h2`）：`"Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", Georgia, serif`（学术出版物封面质感）；
     - 正文与题干：`"PingFang SC", "HarmonyOS Sans SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, sans-serif`（`15.5px`，行高 `1.78`，启用等宽数字 `font-variant-numeric: tabular-nums`）；
     - 数学与代码：数学区用 `"Cambria Math", "STIX Two Math", "Times New Roman", Georgia, serif`，代码与 SPICE 参数用 `"JetBrains Mono", "Cascadia Code", "SFMono-Regular", Consolas, monospace`。
5. **打印友好**：
   - 提供 `@media print` 规则：隐藏切换控件、进度栏、同步面板与勾选胶囊，避免单张题目卡片跨页断裂（`break-inside: avoid`），默认保持答案折叠方便打印成空白刷题纸或模拟考卷。

---

## 2. 必备页面区块（按顺序）

1. **页首元信息栏 + 渐进增强进度控制面板**：
   - 主题名称、当前模式（Sprint / Mastery）、更新时间、适用目标与推荐学习顺序提示。
   - 渐进增强进度条（`.progress-wrap`，默认 `display: none`，JS 激活后显示 `.js-active`）：
     - 实时显示 `已完成 X / 总数（Y%）· 错题 Z 题`（可分别标注日常题库与模拟卷进度）；
     - 快捷操作按钮：`📍 回到上次位置`、`📤 导出/导入进度`、`重置进度`；
     - 折叠式「进度码导出/导入」内联面板（`.sync-panel`）及 `localStorage` 受限提醒条（`.storage-warn`）。
2. **速查与急救折叠抽屉（顶部 3 张 `<details>` 卡）**：
   - `⚡ 核心公式 / 心智模型速查卡`（最精炼的必背规则与对比表）
   - `⚠️ 考场/实战高危避坑 & 原资料勘误表`（明确标出原题印错、单位陷阱）
   - `🩹 课程盲区 1 分钟急救卡`（Phase 2 Gap Check 发现的视频/教程漏讲考点）
3. **快速导航锚点栏（`.jump-bar`）**：
   - 一键跳转各知识模块，并在最右侧醒目标出 **`📝 模拟卷 A`**、**`📝 模拟卷 B`** 直达锚点。
4. **纯 CSS 路径切换器 & 状态筛选栏（`.controls-row`）**：
   - 路径切换（可选）：如 `顺序一：课程分P顺序` / `顺序二：考纲章节顺序`。
   - 状态筛选（必选）：`全部显示` / `仅看未做` / `已做完` / `⭐ 仅看错题`。
5. **日常刷题 / 实战任务卡片流（`.deck`）**：每张卡片包含：
   - 顶部栏（`.card-top`）：左侧来源/类型/分值徽章；右侧双勾选胶囊（`☐ 待做 / ✅ 已做完` + `☆ 错题 / ⭐ 待二刷`，触摸高度 ≥ 36～44px）。
   - 完整无删减的题干（含原题勘误行内提示或内联 SVG 简图）。
   - `<details class="answer-box">`：标准答案（醒目高亮）+ 分步解析 + 一句话秒杀套路/避坑提醒。
6. **考前两套全真原创模拟卷分区（`<section id="mock-exams">` · 强制标配）**：
   - 包含 **模拟卷 A（`#mock-exam-a`）** 与 **模拟卷 B（`#mock-exam-b`）** 两个独立子区块，每套卷首标明：考试时长（如 120 分钟）、满分（如 100 分）、题型与分值分布说明、对标往年真题难度声明。
   - **原创与仿真铁律**：
     - 题型、题量、分值权重与压轴题梯度**严格对标该课程往年真题**，且覆盖全部考纲核心与易错陷阱；
     - 两套卷考点**互补轮换**，所有题干、电路参数、信号表达式、差分/微分方程系数**100% 全新原创**，绝不照搬日常题库或历年真题原数字；
     - 每道模拟题均挂载唯一 `data-qid`（`mock-a-01`、`mock-b-01` 等），完全接入「已做完 / 错题 / 上次位置 / 进度导入导出」体系；
     - 每道模拟题的折叠答案区必须附带**分步采分点（如 `【2分】`）**、完整推导与考场避坑点，且所有数值/代数/变换结果必须经 Python 脚本独立验算无误。
7. **底部覆盖率自检表（Mandatory Coverage Audit）**：
   - **资料与模拟卷维度**：分别汇总①每份原始资料收录数（遗漏必须为 `0`）与日常刷题区合计（Mastery 模式 `≤ 200`）；②两套原创模拟卷题数与分值（单独列项，不挤占日常刷题区上限）；③全页 `.card` 总计（必须与 DOM 中 `.card` 实际数量 100% 一致）。
   - **Mastery 模式知识点维度（硬性要求）**：额外列出「**考纲/目录全知识点 100% 覆盖自检矩阵**」，逐单元映射每个细粒度知识点到具体题卡编号，确保**零知识点遗漏**。

---

## 3. 标准骨架参考模板（零 JS 打底 + 渐进增强进度引擎 + 双原创模拟卷）

生成或升级 `<topic-slug>-workbook.html` 时按以下结构填充，确保配色柔和护眼、移动端与平板触摸目标舒适：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{{TOPIC_TITLE}} — 离线自测刷题本</title>
  <style>
    :root {
      --bg: #f5f2eb;
      --surface: #fffdf9;
      --surface-soft: #f9f6f0;
      --text: #262420;
      --muted: #6b655b;
      --accent: #1b5e54;
      --accent-dark: #13463e;
      --accent-soft: #e8f3f0;
      --done: #236b43;
      --done-soft: #e8f5ec;
      --warn: #b45309;
      --warn-soft: #fdf3e3;
      --danger: #b42318;
      --danger-soft: #fdecec;
      --border: #e6dfd3;
      --shadow: 0 2px 10px rgba(45, 38, 28, 0.045);
      --font-serif: "Songti SC", "Noto Serif SC", "Source Han Serif SC", "STSong", Georgia, serif;
      --font-sans: "PingFang SC", "HarmonyOS Sans SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-math: "Cambria Math", "STIX Two Math", "Times New Roman", Georgia, serif;
      --font-mono: "JetBrains Mono", "Cascadia Code", "SFMono-Regular", Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      padding: 20px 16px 40px;
      font-family: var(--font-sans);
      font-size: 15.5px;
      font-variant-numeric: tabular-nums;
      background-color: var(--bg);
      background-image: radial-gradient(rgba(120, 110, 95, 0.16) 1px, transparent 1px);
      background-size: 22px 22px;
      color: var(--text);
      line-height: 1.78;
      -webkit-font-smoothing: antialiased;
    }
    .container { max-width: 920px; margin: 0 auto; }
    header {
      background: linear-gradient(180deg, #fffefb 0%, #faf6ee 100%);
      border: 1px solid var(--border);
      border-top: 4px solid var(--accent);
      border-radius: 16px;
      padding: 24px 26px;
      margin-bottom: 16px;
      box-shadow: var(--shadow);
    }
    h1 {
      margin: 0 0 8px;
      font-family: var(--font-serif);
      font-size: 1.56rem;
      letter-spacing: -0.015em;
      color: #181613;
      line-height: 1.35;
    }
    .meta { color: var(--muted); font-size: 0.9rem; }

    /* Progressive-enhancement Progress & Sync Panel (hidden if JS blocked) */
    .progress-wrap {
      display: none;
      margin-top: 12px;
      padding: 12px 14px;
      border-radius: 10px;
      background: #f8fafc;
      border: 1px solid var(--border);
    }
    .progress-wrap.js-active { display: block; }
    .progress-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 0.88rem;
      font-weight: 600;
      margin-bottom: 8px;
    }
    .progress-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .action-btn {
      cursor: pointer;
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid #dcd3c4;
      background: #fffdf9;
      color: var(--text);
      font-size: 0.82rem;
      font-weight: 600;
      min-height: 36px;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .action-btn:hover:not(:disabled) { background: #f4efe6; border-color: #c5baa8; }
    .action-btn.primary { border-color: #9ec9bf; color: var(--accent-dark); background: var(--accent-soft); }
    .action-btn.primary:hover:not(:disabled) { background: #d9ece7; }
    .action-btn.danger { color: var(--danger); }
    .action-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .progress-track { height: 9px; background: #e8e1d5; border-radius: 999px; overflow: hidden; }
    .progress-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #1b5e54, #2a8560); transition: width 0.2s ease; }
    .storage-warn {
      display: none;
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--warn-soft);
      color: var(--warn);
      font-size: 0.82rem;
    }
    .sync-panel {
      display: none;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px dashed var(--border);
    }
    .sync-panel.open { display: block; }
    .sync-textarea {
      width: 100%;
      min-height: 68px;
      padding: 8px 10px;
      border: 1px solid #d8cfc0;
      background: #fffdf9;
      border-radius: 8px;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      resize: vertical;
      margin: 6px 0 8px;
    }
    .sync-msg { font-size: 0.82rem; font-weight: 600; margin-left: 6px; }

    /* Top cheat-sheet drawers */
    .drawer {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      margin-bottom: 12px;
      box-shadow: 0 1px 3px rgba(45, 38, 28, 0.04);
      overflow: hidden;
    }
    .drawer > summary {
      cursor: pointer;
      padding: 14px 18px;
      font-weight: 700;
      background: linear-gradient(180deg, #fffefb 0%, #f9f6f0 100%);
      color: #1f1d1a;
      list-style: none;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .drawer > summary::-webkit-details-marker { display: none; }
    .drawer[open] > summary { color: var(--accent-dark); border-bottom: 1px solid var(--border); }
    .drawer-body { padding: 16px 20px 18px; background: var(--surface); }

    /* Jump bar */
    .jump-bar {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      margin: 12px 0;
      padding: 10px 14px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 13px;
      box-shadow: 0 1px 3px rgba(45, 38, 28, 0.04);
      align-items: center;
    }
    .jump-link {
      text-decoration: none;
      padding: 6px 11px;
      border-radius: 8px;
      background: #f3eee5;
      color: #2f2b25;
      font-size: 0.84rem;
      font-weight: 600;
      border: 1px solid transparent;
    }
    .jump-link:hover { background: var(--accent-soft); color: var(--accent-dark); border-color: #b7d7cf; }
    .jump-link.mock-link { background: var(--warn-soft); color: #9a3412; border: 1px solid #f0cfa0; }

    /* Pure-CSS Path Switcher & Frosted Sticky Status Filter (Zero JS + JS fallback) */
    .path-radio, .filter-radio { display: none; }
    .controls-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin: 14px 0;
      padding: 10px 12px;
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(245, 242, 235, 0.92);
      -webkit-backdrop-filter: blur(8px);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid rgba(214, 206, 193, 0.55);
      border-radius: 12px;
    }
    .tab-bar, .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .tab-label, .flt-label {
      cursor: pointer;
      padding: 9px 14px;
      border-radius: 999px;
      border: 1.5px solid #dfd7c9;
      background: var(--surface);
      color: #36322b;
      font-weight: 600;
      font-size: 0.88rem;
      min-height: 42px;
      display: inline-flex;
      align-items: center;
      transition: all 0.15s ease;
    }
    #path-a:checked ~ .controls-row label[for="path-a"],
    #path-b:checked ~ .controls-row label[for="path-b"] {
      background: var(--accent); color: #fffdf9; border-color: var(--accent);
      box-shadow: 0 2px 8px rgba(27, 94, 84, 0.22);
    }
    #flt-all:checked ~ .controls-row label[for="flt-all"],
    #flt-todo:checked ~ .controls-row label[for="flt-todo"],
    #flt-done:checked ~ .controls-row label[for="flt-done"] { background: #2b2722; color: #fffdf9; border-color: #2b2722; }
    #flt-wrong:checked ~ .controls-row label[for="flt-wrong"] { background: var(--danger); color: #fffdf9; border-color: var(--danger); }

    /* Section Headers */
    .section-a, .section-b {
      font-family: var(--font-serif);
      background: linear-gradient(90deg, #e7f2ef 0%, #f5f2eb 100%);
      color: var(--accent-dark);
      border-left: 4px solid var(--accent);
      border-radius: 10px;
      padding: 11px 16px;
      font-weight: 700;
      font-size: 1.02rem;
    }

    /* Elevated Paper Card & Dual Checkboxes (Done + Wrong) */
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px 22px;
      break-inside: avoid;
      box-shadow: 0 1px 3px rgba(45, 38, 28, 0.04);
      transition: border-color 0.18s ease, box-shadow 0.18s ease;
    }
    .card:hover { border-color: #d4cab9; box-shadow: 0 4px 14px rgba(45, 38, 28, 0.055); }
    .card.is-done, .card:has(.done-check:checked) { border-left: 4px solid var(--done); background: #fbfdfb; }
    .card.is-wrong, .card:has(.wrong-check:checked) { border-left: 4px solid var(--danger); }
    .card.last-visited { box-shadow: 0 0 0 3px rgba(27, 94, 84, 0.28), 0 4px 14px rgba(45, 38, 28, 0.055); }
    .card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
    .card-toggles { display: flex; gap: 6px; flex-wrap: wrap; }
    .toggle-pill {
      display: inline-flex;
      align-items: center;
      cursor: pointer;
      user-select: none;
      min-height: 34px;
      padding: 3px 10px;
      border-radius: 999px;
      border: 1px solid #dfd7c9;
      background: #f6f2ea;
      font-size: 0.8rem;
      font-weight: 600;
      color: #5e584e;
    }
    .toggle-pill input { display: none; }
    .toggle-pill .on-txt { display: none; }
    .toggle-pill input:checked ~ .off-txt { display: none; }
    .toggle-pill input:checked ~ .on-txt { display: inline; }
    .toggle-pill.done-pill:has(input:checked), .card.is-done .toggle-pill.done-pill {
      background: var(--done-soft); color: var(--done); border-color: #a9d9b9;
    }
    .toggle-pill.wrong-pill:has(input:checked), .card.is-wrong .toggle-pill.wrong-pill {
      background: var(--danger-soft); color: var(--danger); border-color: #f2b8b5;
    }

    /* Textbook Figure Plate Frames (Balanced Readability: Not Too Big, Not Too Small) */
    .pdf-fig, .fig-box {
      display: block;
      width: fit-content;
      max-width: 100%;
      background: #ffffff;
      border: 1px solid #dfd7c8;
      border-radius: 12px;
      padding: 10px 14px;
      margin: 12px auto 14px;
      text-align: center;
      box-shadow: 0 1px 4px rgba(45, 38, 28, 0.04);
    }
    .pdf-fig img {
      display: block;
      margin: 0 auto;
      width: auto;
      height: auto;
      max-width: min(100%, 460px);
      max-height: 320px;
      object-fit: contain;
      border-radius: 4px;
      cursor: zoom-in;
    }
    .pdf-fig.fig-wide img {
      max-width: min(100%, 580px);
      max-height: 360px;
    }
    .pdf-fig svg, .fig-box svg {
      display: block;
      margin: 0 auto;
      max-width: min(100%, 460px);
      height: auto;
      max-height: 320px;
      cursor: zoom-in;
    }
    .pdf-fig.fig-wide svg, .fig-box.fig-wide svg {
      max-width: min(100%, 560px);
      max-height: 340px;
    }
    .pdf-fig figcaption { color: #7a7368; font-size: 0.79rem; margin-top: 8px; line-height: 1.45; }

    /* Progressive-enhancement Click-to-Zoom Lightbox (safe when JS disabled) */
    .fig-lightbox {
      display: none;
      position: fixed;
      inset: 0;
      z-index: 999;
      background: rgba(24, 22, 19, 0.82);
      padding: 20px;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 10px;
    }
    .fig-lightbox.open { display: flex; }
    .fig-lightbox-stage {
      background: #ffffff;
      border-radius: 12px;
      padding: 14px;
      max-width: 94vw;
      max-height: 84vh;
      overflow: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.35);
    }
    .fig-lightbox-stage img { max-width: 90vw; max-height: 78vh; width: auto; height: auto; display: block; }
    .fig-lightbox-stage svg { width: min(88vw, 760px); max-height: 78vh; height: auto; display: block; }
    .fig-lightbox-cap { color: #f5f2eb; font-size: 0.88rem; text-align: center; max-width: 90vw; }
    .fig-lightbox-close {
      position: fixed;
      top: 14px;
      right: 18px;
      background: rgba(255, 253, 249, 0.92);
      color: #262420;
      border: 1px solid #d6cbb8;
      border-radius: 999px;
      padding: 6px 14px;
      font-weight: 700;
      cursor: pointer;
    }

    /* Foldable Notebook Answer Flap + Textbook Math & Code */
    .answer-box {
      margin-top: 14px;
      border: 1px dashed #d3c9b8;
      border-radius: 11px;
      background: var(--surface-soft);
    }
    .answer-box > summary { cursor: pointer; padding: 11px 15px; font-weight: 700; color: var(--accent-dark); min-height: 44px; display: flex; align-items: center; }
    .answer-content { padding: 12px 16px 16px; border-top: 1px dashed #d8cebe; }
    .math, .math-block, .frac { font-family: var(--font-math); }
    .math-block { background: #f6f2ea; border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; margin: 8px 0; text-align: center; }
    code { font-family: var(--font-mono); background: #f2ede4; border: 1px solid #e4ddd0; padding: 1px 6px; border-radius: 5px; font-size: 0.85em; }

    /* Filter rules (works via :has() without JS AND via .is-done/.is-wrong with JS) */
    #flt-todo:checked ~ .deck .card:has(.done-check:checked),
    #flt-todo:checked ~ .deck .card.is-done,
    #flt-todo:checked ~ .mock-section .card:has(.done-check:checked),
    #flt-todo:checked ~ .mock-section .card.is-done { display: none; }

    #flt-done:checked ~ .deck .card:not(:has(.done-check:checked)):not(.is-done),
    #flt-done:checked ~ .mock-section .card:not(:has(.done-check:checked)):not(.is-done) { display: none; }

    #flt-wrong:checked ~ .deck .card:not(:has(.wrong-check:checked)):not(.is-wrong),
    #flt-wrong:checked ~ .mock-section .card:not(:has(.wrong-check:checked)):not(.is-wrong) { display: none; }

    /* Exam-Booklet Mock Exam Section */
    .mock-section { margin-top: 30px; }
    .mock-banner {
      background: linear-gradient(135deg, #1a4b43 0%, #233835 100%);
      border-bottom: 3px solid #d97706;
      color: #fff;
      border-radius: 16px;
      padding: 22px 24px;
      margin-bottom: 14px;
      box-shadow: 0 4px 14px rgba(45, 38, 28, 0.08);
    }
    .mock-banner h2 { font-family: var(--font-serif); margin: 0 0 6px; font-size: 1.32rem; }
    .mock-paper-header {
      background: linear-gradient(180deg, #fffefb 0%, #faf5ec 100%);
      border: 1.5px solid #d6cbb8;
      border-left: 6px solid #b45309;
      border-radius: 13px;
      padding: 16px 20px;
      margin: 22px 0 12px;
    }
    .mock-paper-header h3 { font-family: var(--font-serif); margin: 0 0 6px; color: #1f1c18; }
    .mock-deck { display: flex; flex-direction: column; gap: 14px; }

    @media (max-width: 640px) {
      body { padding: 12px 10px 32px; font-size: 15px; }
      header { padding: 18px 16px; }
      header h1 { font-size: 1.32rem; }
      .card { padding: 15px 14px; }
      .pdf-fig, .fig-box { width: 100%; padding: 8px 10px; }
      .pdf-fig img, .pdf-fig svg, .fig-box svg { max-width: 100%; max-height: 280px; }
      .pdf-fig.fig-wide img, .pdf-fig.fig-wide svg, .fig-box.fig-wide svg { max-width: 100%; max-height: 300px; }
    }
    @media print {
      body { background: #fff !important; background-image: none !important; color: #000; padding: 0; }
      .progress-wrap, .jump-bar, .controls-row, .drawer, .card-toggles { display: none !important; }
      .card, header, .audit { border: 1px solid #ccc; box-shadow: none !important; background: #fff !important; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>{{TOPIC_TITLE}}</h1>
      <div class="meta">模式：{{MODE}} · 更新日期：{{DATE}} · 零 JS 打底 + 本地自动保存进度 + 文末两套原创模拟卷</div>
      <div class="progress-wrap" id="progress-wrap">
        <div class="progress-row">
          <span id="progress-text">正在加载本地进度...</span>
          <div class="progress-actions">
            <button type="button" class="action-btn primary" id="resume-btn" disabled>📍 回到上次位置</button>
            <button type="button" class="action-btn" id="sync-toggle-btn">📤 导出/导入进度</button>
            <button type="button" class="action-btn danger" id="reset-btn">清空进度</button>
          </div>
        </div>
        <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>
        <div class="storage-warn" id="storage-warn">⚠️ 当前阅读器限制了本地自动保存（常见于微信/文件管理器临时预览），建议改用系统浏览器打开，或退出前点击「导出/导入进度」复制备份码！</div>
        <div class="sync-panel" id="sync-panel">
          <div class="meta">复制下方进度码即可备份或跨设备同步；将旧进度码粘贴到框内后点「导入进度」即可恢复：</div>
          <textarea class="sync-textarea" id="sync-code" spellcheck="false"></textarea>
          <div class="progress-actions">
            <button type="button" class="action-btn primary" id="copy-sync-btn">📋 复制进度码</button>
            <button type="button" class="action-btn" id="download-sync-btn">💾 下载 JSON 备份</button>
            <button type="button" class="action-btn" id="import-sync-btn">📥 导入上方进度码</button>
            <span class="sync-msg" id="sync-msg"></span>
          </div>
        </div>
      </div>
    </header>

    <!-- Top 3 drawers + jump bar + pure-CSS radios + daily .deck + #mock-exams + .audit -->
  </div>

  <!-- Optional progressive enhancement ONLY: safe to block or remove -->
  <script>
  (function () {
    var KEY = 'learn_everything_{{TOPIC_SLUG}}_v1';
    var cards = Array.prototype.slice.call(document.querySelectorAll('.card[data-qid]'));
    var wrap = document.getElementById('progress-wrap');
    if (!cards.length || !wrap) return;
    wrap.classList.add('js-active');

    var txt = document.getElementById('progress-text');
    var fill = document.getElementById('progress-fill');
    var resumeBtn = document.getElementById('resume-btn');
    var syncToggleBtn = document.getElementById('sync-toggle-btn');
    var syncPanel = document.getElementById('sync-panel');
    var syncCode = document.getElementById('sync-code');
    var syncMsg = document.getElementById('sync-msg');
    var copySyncBtn = document.getElementById('copy-sync-btn');
    var downloadSyncBtn = document.getElementById('download-sync-btn');
    var importSyncBtn = document.getElementById('import-sync-btn');
    var resetBtn = document.getElementById('reset-btn');
    var storageWarn = document.getElementById('storage-warn');

    var state = { done: {}, wrong: {}, lastQid: '', path: '', filter: '' };
    var storageOk = true;

    function loadState() {
      try {
        var raw = localStorage.getItem(KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            state.done = parsed.done || {};
            state.wrong = parsed.wrong || {};
            state.lastQid = parsed.lastQid || '';
            state.path = parsed.path || '';
            state.filter = parsed.filter || '';
          }
        }
      } catch (e) {
        storageOk = false;
        if (storageWarn) storageWarn.style.display = 'block';
      }
    }

    function saveState() {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch (e) {
        storageOk = false;
        if (storageWarn) storageWarn.style.display = 'block';
      }
      if (syncPanel && syncPanel.classList.contains('open') && syncCode) {
        syncCode.value = JSON.stringify(state);
      }
    }

    function applyToDOM() {
      var doneCount = 0, wrongCount = 0;
      cards.forEach(function (card) {
        var qid = card.getAttribute('data-qid');
        var d = card.querySelector('.done-check');
        var w = card.querySelector('.wrong-check');
        var isDone = !!state.done[qid];
        var isWrong = !!state.wrong[qid];
        if (d) d.checked = isDone;
        if (w) w.checked = isWrong;
        card.classList.toggle('is-done', isDone);
        card.classList.toggle('is-wrong', isWrong);
        if (isDone) doneCount++;
        if (isWrong) wrongCount++;
      });
      var pct = Math.round((doneCount / cards.length) * 100);
      if (txt) txt.textContent = '已完成 ' + doneCount + ' / ' + cards.length + ' 题（' + pct + '%）· ⭐ 错题 ' + wrongCount + ' 题' + (storageOk ? ' · 自动保存已开启' : ' · 仅本次会话');
      if (fill) fill.style.width = pct + '%';
      if (resumeBtn) {
        if (state.lastQid && document.querySelector('.card[data-qid="' + state.lastQid + '"]')) {
          resumeBtn.disabled = false;
          resumeBtn.textContent = '📍 回到上次位置（' + state.lastQid + '）';
        } else {
          resumeBtn.disabled = true;
          resumeBtn.textContent = '📍 回到上次位置';
        }
      }
    }

    loadState();
    if (state.path) { var pr = document.getElementById(state.path); if (pr) pr.checked = true; }
    if (state.filter) { var fr = document.getElementById(state.filter); if (fr) fr.checked = true; }

    cards.forEach(function (card) {
      var qid = card.getAttribute('data-qid');
      var d = card.querySelector('.done-check');
      var w = card.querySelector('.wrong-check');
      var ans = card.querySelector('details.answer-box');
      function markLast() { state.lastQid = qid; saveState(); applyToDOM(); }
      if (d) d.addEventListener('change', function () {
        if (d.checked) state.done[qid] = 1; else delete state.done[qid];
        markLast();
      });
      if (w) w.addEventListener('change', function () {
        if (w.checked) state.wrong[qid] = 1; else delete state.wrong[qid];
        markLast();
      });
      if (ans) ans.addEventListener('toggle', function () {
        if (ans.open) markLast();
      });
    });

    document.querySelectorAll('.path-radio').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) { state.path = r.id; saveState(); } });
    });
    document.querySelectorAll('.filter-radio').forEach(function (r) {
      r.addEventListener('change', function () { if (r.checked) { state.filter = r.id; saveState(); } });
    });

    if (resumeBtn) resumeBtn.addEventListener('click', function () {
      if (!state.lastQid) return;
      var fltAll = document.getElementById('flt-all');
      if (fltAll) { fltAll.checked = true; state.filter = 'flt-all'; saveState(); }
      var target = document.querySelector('.card[data-qid="' + state.lastQid + '"]');
      if (target) {
        cards.forEach(function (c) { c.classList.remove('last-visited'); });
        target.classList.add('last-visited');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });

    if (syncToggleBtn && syncPanel) syncToggleBtn.addEventListener('click', function () {
      syncPanel.classList.toggle('open');
      if (syncPanel.classList.contains('open') && syncCode) {
        syncCode.value = JSON.stringify(state);
        if (syncMsg) syncMsg.textContent = '';
      }
    });

    if (copySyncBtn && syncCode) copySyncBtn.addEventListener('click', function () {
      syncCode.value = JSON.stringify(state);
      syncCode.select();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(syncCode.value);
        } else {
          document.execCommand('copy');
        }
        if (syncMsg) { syncMsg.style.color = '#15803d'; syncMsg.textContent = '✅ 已复制进度码！'; }
      } catch (e) {
        if (syncMsg) { syncMsg.style.color = '#b45309'; syncMsg.textContent = '请手动全选文本框复制'; }
      }
    });

    if (downloadSyncBtn) downloadSyncBtn.addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = KEY + '_backup.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });

    if (importSyncBtn && syncCode) importSyncBtn.addEventListener('click', function () {
      try {
        var imported = JSON.parse(syncCode.value.trim());
        if (!imported || typeof imported !== 'object') throw new Error('invalid');
        state.done = imported.done && typeof imported.done === 'object' ? imported.done : {};
        state.wrong = imported.wrong && typeof imported.wrong === 'object' ? imported.wrong : {};
        state.lastQid = typeof imported.lastQid === 'string' ? imported.lastQid : '';
        saveState();
        applyToDOM();
        if (syncMsg) { syncMsg.style.color = '#15803d'; syncMsg.textContent = '✅ 进度已成功导入并保存！'; }
      } catch (e) {
        if (syncMsg) { syncMsg.style.color = '#b91c1c'; syncMsg.textContent = '❌ 格式无效，请粘贴完整的 JSON 进度码'; }
      }
    });

    if (resetBtn) resetBtn.addEventListener('click', function () {
      if (!confirm('确定清空全部已做完与错题标记吗？（建议先点「导出进度」备份）')) return;
      state = { done: {}, wrong: {}, lastQid: '', path: state.path, filter: 'flt-all' };
      try { localStorage.removeItem(KEY); } catch (e) {}
      applyToDOM();
    });

    applyToDOM();

    /* Progressive-enhancement Click-to-Zoom Lightbox for Figures */
    var lb = document.createElement('div');
    lb.className = 'fig-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.innerHTML = '<button type="button" class="fig-lightbox-close" aria-label="关闭放大图">✕ 关闭</button><div class="fig-lightbox-stage"></div><div class="fig-lightbox-cap"></div>';
    document.body.appendChild(lb);
    var lbStage = lb.querySelector('.fig-lightbox-stage');
    var lbCap = lb.querySelector('.fig-lightbox-cap');
    var lbClose = lb.querySelector('.fig-lightbox-close');
    function closeLb() { lb.classList.remove('open'); lbStage.innerHTML = ''; }
    lb.addEventListener('click', function (e) { if (e.target === lb || e.target === lbClose) closeLb(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && lb.classList.contains('open')) closeLb(); });
    document.querySelectorAll('.pdf-fig img, .pdf-fig svg, .fig-box svg').forEach(function (el) {
      el.setAttribute('title', '点击放大查看高清原图');
      el.addEventListener('click', function () {
        lbStage.innerHTML = '';
        var clone = el.cloneNode(true);
        clone.removeAttribute('style');
        clone.removeAttribute('width');
        clone.removeAttribute('height');
        lbStage.appendChild(clone);
        var fig = el.closest('figure');
        var cap = fig && fig.querySelector('figcaption');
        lbCap.textContent = cap ? cap.textContent : (el.getAttribute('alt') || el.getAttribute('aria-label') || '点击背景或按 Esc 关闭');
        lb.classList.add('open');
      });
    });
  })();
  </script>
</body>
</html>
```

## 4. 生成后验证要求

生成或升级 `<topic-slug>-workbook.html` 后，必须用脚本自动核对：
1. **零 JS 降级安全性**：即使完全移除底部 `<script>` 标签，全部题目、路径切换、速查抽屉、模拟卷与折叠答案仍 100% 正常显示与交互。
2. **零外部依赖**：无外部 CDN 字体、CSS、JS 或 MathJax/KaTeX 链接。
3. **唯一标识与进度绑定**：每张 `.card` 均具备唯一 `data-qid`，且内部 `.done-check` 与 `.wrong-check` 的 `id`/`for` 唯一匹配，底部 JS 语法通过校验。
4. **【强制阻断】全量零漏网图检 & 图片可读性尺寸核查**：扫描全部题卡，确认①凡出现「如图所示 / 如下图 / 题图 / 见图 / 电路拓扑 / 波形图 / 频谱图 / 特性曲线 / 波特图 / 模拟图 / 框图」的题卡 100% 含有有效解码的 Base64 `<img>` 或通过 XML 校验的 `<svg>`，缺图数必须为 **`0`**，外露 `纯文字电路拓扑` 必须为 **`0`**；②全部内联 PNG 无过小糊图（宽 `≥ 240px`），CSS 具备 `max-width` 与 `max-height` 分级联合护栏（常规单图 `≤ 460×320px`，宽幅/多子图 `≤ 580×360px`），且所有 `<svg>` 具备 `viewBox` 并响应式缩放不溢出窄屏。
5. **双原创模拟卷数值验算**：文末两套原创模拟卷的所有数值计算、传递函数、变换与电路指标必须经 Python 脚本逐题验算通过，确认零计算错误、零与原题撞数字。
6. **自检表计数一致**：底部覆盖率自检表的「日常刷题区 + 两套原创模拟卷 = 总题卡数」与页面实际渲染的 `.card` 数量 100% 严格一致。
