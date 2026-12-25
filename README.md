# 云·鸣潮桌面端（CloudWuwaDesktop）

非官方桌面外壳：用 **Electron**（内置 Chromium）包住云·鸣潮官方网页
<https://mc.kurogames.com/cloud/>，在 Windows 和 Linux 桌面上以独立窗口运行，
体验接近"客户端"。与库洛游戏（Kuro Games）无关。

- 不需要 Microsoft Edge WebView2 Runtime（内置 Chromium，自带完整内核）。
- 官方并没有 PC 云客户端；云·鸣潮在 PC 上就是网页版，本项目只是外壳。

## 支持平台

| 平台 | 产物 | 要求 |
| --- | --- | --- |
| Windows x64 | `cloud-wuwa-desktop-<ver>-win-x64.zip` | Windows 10/11 x64 |
| Linux x64 | `cloud-wuwa-desktop-<ver>-linux-x86_64.AppImage`、`cloud-wuwa-desktop-<ver>-linux-x64.tar.gz` | 带图形桌面的 x64 Linux（X11 或 XWayland） |

从 [Releases](../../releases) 的滚动预发布 `ci-latest` 下载（由 GitHub Actions 自动构建），
同页 `MD5SUMS.txt` 列出各附件的 MD5/SHA256。

### 运行

- **Windows**：解压 zip，运行 `CloudWuwaDesktop.exe`。
- **Linux（AppImage）**：

  ```bash
  chmod +x cloud-wuwa-desktop-*-linux-x86_64.AppImage
  ./cloud-wuwa-desktop-*-linux-x86_64.AppImage
  ```

  如果系统没装 FUSE2（如部分 Ubuntu 24.04），可用
  `./cloud-wuwa-desktop-*-linux-x86_64.AppImage --appimage-extract-and-run`。
  如果在 Ubuntu 24.04 上因 AppArmor 限制非特权用户命名空间导致启动报 sandbox 错误，
  可用 `./cloud-wuwa-desktop-*.AppImage --no-sandbox` 启动。
- **Linux（tar.gz）**：解压后运行目录里的 `CloudWuwaDesktop`，参数同上。

## 功能

- 单实例：重复启动会唤回已有窗口。
- 登录、充值等 `window.open` 弹窗在应用内新窗口中打开，共享登录态；
  外部站点（apps.apple.com、itunes.apple.com、download.kurogames.com、备案站、
  kurogames.com / www.kurogames.com、kurogame.jobs.feishu.cn）交给系统默认浏览器。
- 热键（主进程 `before-input-event` 处理）：
  - `F11` 切换全屏
  - `F5` 刷新
  - `Alt+←` 后退
  - `F12` / `Ctrl+Shift+I` 开发者工具
- 网页 HTML5 全屏（游戏画面全屏）由 Electron 原生支持。
- 运行时阻止显示器休眠（`powerSaveBlocker`），关闭应用后恢复。
- 记忆窗口位置/大小/最大化，保存在用户数据目录的 `settings.json`。
- 自动播放策略放宽（`autoplay-policy=no-user-gesture-required`）。
- UA 伪装为纯 Chrome（不暴露 Electron 标识）。
- 文本框/选中文本有基础右键菜单（撤销/剪切/复制/粘贴/全选）。

## 用户数据目录

- Windows：`%APPDATA%\CloudWuwaDesktop`（设置 `settings.json` 与 Chromium 缓存/登录态）
- Linux：`~/.config/CloudWuwaDesktop`

删除该目录即可重置窗口设置和登录态。

## 构建与冒烟测试

只通过 GitHub Actions 手动构建：仓库 Actions 页面选择 **build** → Run workflow
（`.github/workflows/build.yml`，仅 `workflow_dispatch`）。

流程：

1. **build-windows**（windows-latest）：`npm ci` → 运行
   `electron . --smoke-test <文件>` 冒烟 → `electron-builder --win zip` →
   上传 `dist/*.zip`。
2. **build-linux**（ubuntu-latest）：`npm ci` → 安装/使用 `xvfb`，运行
   `electron --no-sandbox . --smoke-test <文件>` 冒烟 → `electron-builder --linux AppImage tar.gz` →
   上传 `dist/*.AppImage`、`dist/*.tar.gz`。
3. **publish**：收集两端产物 + `MD5SUMS.txt`，更新滚动预发布 `ci-latest`。

冒烟测试 `--smoke-test <文件>` 会让应用正常启动、加载
<https://mc.kurogames.com/cloud/>，轮询 `#app` 挂载子节点，最多 60 秒，写出：

```text
init_ok=1
navigation_ok=1
app_mounted=true
url=...
title=...
electron=...
chrome=...
platform=win32|linux
arch=x64
exit_code=0
```

CI 要求 `init_ok=1`、`navigation_ok=1`、`app_mounted=true`，出现 `init_ok=0` 或
`timeout=1` 即失败。冒烟只验证内核初始化、站点加载和 SPA 挂载；
登录弹窗、云游戏串流、全屏、手柄、单实例等交互仍需实机验证。

本地开发（非 CI 构建）参考：`npm ci`、`npm start`、`npm run smoke`、
`npm run dist:win`、`npm run dist:linux`。

## 图标

`tools/make-icon.ps1`（Windows PowerShell 5.1+）生成 `build/icon.ico`
（16/24/32/48/64/128/256 多尺寸 32bpp DIB）和 `build/icon.png`（512×512），
分别供 electron-builder 的 Windows / Linux 目标使用。

## 版本号约定

`0.x.y`：首位 `0` 暂时不动；新增功能次位 +1，修复/小改动末位 +1。
当前版本写在 `package.json` 的 `version`，workflow 与发布说明均从此读取。
