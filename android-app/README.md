# 刷题本管家 Android App（Learn-Everything Workbook）

面向 **Android 平板（深度优化 120Hz 手写笔体验，实测适配 OnePlus Pad + Stylo 及主流 Android 平板）** 打造的原生离线刷题本客户端。配合电脑端零依赖同步服务 `serve_lan_sync.py`，彻底解决 Android 浏览器打开本地 HTML 遇到的 `content://` 权限失效、后台杀进程报错（`ERR_ACCESS_DENIED`）、以及更新刷题本覆盖进度与笔迹的问题。

---

## 核心特性

- **松绿纸本与木质书架 UI（`DESIGN.md` v3.0）**：3:4 精装书封、立体木质书架搁板、点选书本弹出过渡动画，支持 **Frame-0 零闪烁系统日夜主题同步**。
- **永久固定 HTTPS 域（`WebViewAssetLoader`）**：每本刷题本以 `https://appassets.androidplatform.net/workbooks/<id>.html` 加载，`localStorage` 刷题进度与 `IndexedDB`（`learn_everything_ink_v1`）手写笔迹跨版本更新永久保留，系统后台回收进程后重开永不丢失。
- **Tailscale 加密私网双向同步**：校园网环境下无需暴露局域网，输入一次电脑 Tailscale 地址（`http://100.x.x.x:8765`）即可自动记住；支持 **双向 Gzip 压缩、4 路并行 SHA-256 增量下载**，以及做题进度与手写笔迹的智能合并同步（退出刷题本时也可自动静默备份至电脑）。
- **离线导入 + SAF 原生完整备份**：支持通过系统文件选择器直接导入任意 `.html` 刷题本；刷题本内的完整备份导出与导入（含手写笔迹与错因 `.json`）均通过 Android 原生 SAF 文件选择器完成。
- **120Hz 手写体验优先**：硬件加速、禁用系统 WebView 缩放以保留 Studio 画板双指缩放/平移、横竖屏旋转不重载 WebView、支持 B 站网课链接直达客户端、返回手势优先关闭弹窗/灯箱、支持一键隐藏顶栏沉浸刷题。

---

## 一、获取安装包（`.apk`）

### 方式 A：GitHub Actions 云端自动构建（推荐，无需本地安装 Android Studio）

1. Fork 或推送本仓库到你的 GitHub。
2. 打开仓库页面的 **Actions** 标签页，选择 **Build Android Workbook APK** 工作流。
3. 点击 **Run workflow**（修改 `android-app/` 并 push 时也会自动触发）。
4. 构建完成后，在任务底部的 **Artifacts** 中下载 `LearnEverything-Workbook-debug-apk`，解压得到 `app-debug.apk` 并安装到平板。

> **进阶提示（覆盖安装不掉数据）**：如果你经常自行云端构建新版 APK，可在本地生成一次 `debug.keystore`，将其 Base64 编码后存入 GitHub 仓库 Secrets 的 `ANDROID_DEBUG_KEYSTORE_B64`。这样每次云端打出的包签名一致，可以直接覆盖安装，保留所有本地刷题本与笔迹数据。

### 方式 B：本地 Android Studio 构建

1. 使用 Android Studio（Ladybug 2024.2+，内置 JDK 17）直接打开 `android-app/` 目录。
2. 等待 Gradle 8.9 同步完成，点击 **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**，或直接 USB 连接平板点击 Run。

---

## 二、配置电脑 ↔ 平板一键同步

### 推荐方式：Tailscale 加密私网同步（校园网零暴露、跨 Wi-Fi 可用）

1. 在电脑与 Android 平板上均安装并登录同一个 [Tailscale](https://tailscale.com/) 账号。
2. 在电脑仓库根目录运行零依赖同步服务：

   ```powershell
   python .agents/skills/learn-everything/scripts/serve_lan_sync.py
   ```

   （可选参数：`--port 8765` 指定端口）

3. 终端会打印类似如下的地址：

   ```text
   平板 App 同步地址 :  http://100.x.x.x:8765
   ```

4. 在平板打开 **「刷题本」App**：
   - 点击右上角 **⚙**，填入终端显示的 Tailscale 地址（仅需填一次，后续自动记住）；
   - 点击 **「保存并同步」**，即可一键增量拉取电脑端所有课程刷题本；
   - 刷题页面右上角点击 **☁** 可随时与电脑双向合并进度与手写笔迹（长按 **☁** 可打开推送/拉取/退出自动备份选项）。

### 备选方式：家庭 / 手机热点局域网同步

如不方便使用 Tailscale，且电脑与平板位于同一个受信局域网或热点下，可显式开启局域网模式：

```powershell
python .agents/skills/learn-everything/scripts/serve_lan_sync.py --allow-lan
```

> 若 Windows 弹出防火墙提示，请仅勾选允许「专用网络」访问 Python。在 App 中填入终端显示的 `http://192.168.x.x:8765` 即可同步。
