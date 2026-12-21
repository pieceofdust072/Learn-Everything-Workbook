# NJUPT（南京邮电大学）开源复习资料与题库来源索引

当学习主题属于**南京邮电大学课程 / 期末复习 / 阶段测验**时，若用户未单独提供完整题库或明确要求补充习题，**优先从以下开源站点与 GitHub 仓库中检索并提取历年真题、复习题、课件与笔记**，下载/整理到 `<topic-slug>/materials/` 后再进入 Phase 1（勘误与挂载）。

---

## 1. 核心门户与 GitHub 组织（首选）

| 名称 | 类型 | 地址 | 适用课程与内容 |
| :--- | :--- | :--- | :--- |
| **NJUPTFreeExams 官方门户** | 静态文档/导航站 | `https://njuptfreeexams.netlify.app`（原 `njuptfreeexams.github.io` 迁移） | 全校课程攻略导航、复习指南与仓库总入口 |
| **NJUPTFreeExams GitHub 组织** | GitHub 组织主页 | `https://github.com/NJUPTFreeExams` | 浏览全部学院分仓库与最新更新 |
| **通识/公共基础课仓库** | GitHub Repo | `https://github.com/NJUPTFreeExams/NJUPT-General-Free-Exams` | **高数、大学物理、线性代数、概率论、大学英语、思政、计算机基础**等全校公共课历年卷与复习资料 |
| **计院 / 软院 / 网安仓库** | GitHub Repo | `https://github.com/NJUPTFreeExams/NJUPT-CS-FREE` | 计算机、软件工程、信息安全/网安核心课（OS、数据库、计网、数据结构、计系基础、Web 安全等） |
| **通信工程仓库** | GitHub Repo | `https://github.com/NJUPTFreeExams/NJUPT-TE-Free-Exams` | 通信工程专业课真题、复习重点与手写笔记 |
| **自动化专业仓库** | GitHub Repo | `https://github.com/NJUPTFreeExams/NJUPT-AUTO-Free-Exams` | 自动化专业核心课与基础课资料 |
| **材料院仓库** | GitHub Repo | `https://github.com/NJUPTFreeExams/NJUPT-IAM-FREE-Exams` | 材料科学与工程历年试卷与复习资料 |
| **计科自学指南** | 文档站 + Repo | `https://njuptfreeexams-cst-self-learning.pages.dev` (`NJUPTFreeExams/CST-Self-Learning`) | 计科路线图与系统自学参考（适合 Mastery 模式） |

---

## 2. 补充学院与专题开源仓库

| 仓库 | 地址 | 侧重内容 |
| :--- | :--- | :--- |
| **NJUPT-CS-Free-Exams（历史/镜像）** | `https://github.com/NJUPT-Sivan/NJUPT-CS-Free-Exams` / `https://github.com/WhiteStart/NJUPT-CS-Free-Exams` | 数理基础类（含大物上/下、物理实验等）与计院历年真题补充 |
| **NJUPT_AUTO_StudyMaterials** | `https://github.com/xsro/NJUPT_AUTO_StudyMaterials` | 自动化大一至大四资料（含大物、电路、模电/数电等） |
| **NJUPT-AP-Free-Exams（应用物理）** | `https://github.com/lemoxiao/NJUPT-AP-Free-Exams` | 力学、热学、电磁学、光学、数理方法等物理进阶资料 |
| **NJUPT-CS-Courses** | `https://github.com/renyuanzhe/NJUPT-CS-Courses` | 计院实验报告、大作业与课程资料（数据结构、离散、OS、汇编、密码学、软工等） |
| **NJUPT-IOT-courses** | `https://github.com/Hope-1893/NJUPT-IOT-courses` | 物联网学院相关课程资料 |
| **南邮计软网安 StuDev** | `https://github.com/NJUPT-CS-StuDev/studev` | 学业经验专栏、Markdown 知识沉淀与校园服务 |

---

## 3. 自动提取与落盘流程

当为某门南邮课程提取复习习题时，按以下顺序操作：

1. **按课程归属定位目标仓库**：
   - 公共基础课（高数、大物、线代、概率论、思政等）→ 优先查 `NJUPT-General-Free-Exams`，再查 `NJUPT-CS-Free-Exams` / `NJUPT_AUTO_StudyMaterials` 交叉补充。
   - 专业课 → 按对应学院仓库（CS / TE / AUTO / IAM / IOT / AP）定位。
2. **检索并拉取目标目录（不要整仓全量克隆以免体积过大）**：
   - 使用 GitHub API / `git clone --filter=blob:none --sparse`（稀疏检出）或直接定位对应课程文件夹，只拉取当前科目所需的真题、复习题、重点 PPT/PDF 到 `<topic-slug>/materials/`。
   - 若网络或 GitHub 限流导致无法直接下载，使用浏览器子代理访问对应仓库页面核对目录并引导/提取文本。
3. **来源标注与去重勘误**：
   - 在 `study-map.md` 中注明提取自哪个开源仓库与具体路径/年份。
   - 开源回忆卷与老题库常存在印错、旧大纲超纲题或答案笔误，进入 Phase 1 后**必须**结合用户当学期 PPT/考纲完成去重与勘误标注。

---

## 4. 用户自定义补充站（随时追加）

> 如果用户后续补充其他南邮 Alist / 网盘 / 私人 Wiki / 学院站点链接，直接追加到下方表格中并优先使用：

| 站点名称 | 地址 | 备注 |
| :--- | :--- | :--- |
| *(待按用户补充追加)* | — | — |
