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

- **固定分辨率档位**：普通窗口的内容区只能是以下 8 档之一（默认 1080P），
  通过窗口顶部的「分辨率」菜单切换，选择结果保存到 `settings.json`：

  | 档位 | 内容区分辨率 |
  | --- | --- |
  | 720P | 1280×720 |
  | 900P | 1600×900 |
  | 1080P | 1920×1080 |
  | 1200P | 1920×1200 |
  | 2K 3:2 | 2160×1440 |
  | 2K | 2560×1440 |
  | 2K 带鱼屏 | 3440×1440 |
  | 4K | 3840×2160 |

  最小 720P、最大 4K；**不允许自定义分辨率**：窗口不可拖动缩放，
  最大化会被阻止并恢复为当前档位尺寸；网页发起的 HTML5 全屏请求
  也会被立即退出，保持固定内容区大小。
  「分辨率」子菜单末尾的分隔线后有「全屏」复选框：勾选后进入原生全屏
  （铺满当前显示器，隐藏边框、菜单栏和任务栏），全屏状态与当前档位一起保存
  （如 `{"resolution": "1080p", "fullscreen": true}`），下次启动自动恢复全屏。
  全屏时按一次 `Alt` 可唤出菜单栏，选择任意分辨率档位或再次点击「全屏」
  即可退出全屏并恢复该档位的固定尺寸。
  窗口在该档位下居中于当前显示器；若档位大于显示器，窗口仍按档位实际尺寸创建
  （超出部分在屏幕外），超出的轴贴齐当前显示器工作区左上角（未超出的轴居中）。
  档位尺寸指窗口**内容区**的逻辑像素（DIP，系统缩放 125%/150% 时对应物理像素按比例放大），
  标题栏和菜单栏在内容区之外。
- **刷新页面**：窗口顶部菜单栏在「分辨率」旁边有「刷新页面」按钮，
  点击后重新加载当前页面（`webContents.reload()`）。官方网页在云游戏运行时会用
  `beforeunload` 阻止离开，外壳会放行该拦截，保证刷新和关闭窗口不会被静默取消。
- **不响应网页/浏览器快捷键**：主进程不再拦截任何按键（无 F11/F5/Alt+←/F12/
  Ctrl+Shift+I），所有键盘输入原样交给网页（游戏）处理，像原生客户端一样。
- 单实例：重复启动会唤回已有窗口。
- 登录、充值等 `window.open` 弹窗在应用内新窗口中打开，共享登录态；
  外部站点（apps.apple.com、itunes.apple.com、download.kurogames.com、备案站、
  kurogames.com / www.kurogames.com、kurogame.jobs.feishu.cn）交给系统默认浏览器。
- 运行时阻止显示器休眠（`powerSaveBlocker`），关闭应用后恢复。
- 自动播放策略放宽（`autoplay-policy=no-user-gesture-required`）。
- UA 伪装为纯 Chrome（不暴露 Electron 标识）。

### 外设与手柄

- 官方网页通过浏览器标准 **Gamepad API**（`navigator.getGamepads()`）识别手柄，
  并把 Xbox / PlayStation 手柄类型通过 `OnGamePadDeviceChange` 告知腾讯云游戏 SDK
  （SDK 初始化参数 `needGamepad: true`）。外壳直接暴露 Chromium 自带的 Gamepad API，
  不拦截任何键盘、鼠标或手柄输入；`backgroundThrottling: false` 让窗口后台/遮挡时
  定时器与轮询不被节流。
- **Windows**：Xbox 手柄走 Windows.Gaming.Input / XInput；DualShock 4、DualSense
  等 HID 手柄走 RawInput。Chromium 会在 `gamepad.id` 中带上
  `Vendor: xxxx Product: xxxx`，官方网页据此识别 PlayStation（vendor `054c`）。
- **Linux**：Chromium 通过 udev 枚举 `/dev/input/event*`、`/dev/input/js*`、
  `/dev/hidraw*`。需要系统有 `libudev`（Debian/Ubuntu 包名为 `libudev1`，
  Fedora 为 `systemd-libs`，Arch 由 `systemd` 提供），且当前用户
  对这些设备节点有读权限（桌面登录会话通常由 udev / systemd-logind 自动授予）。
  若手柄无法识别，可检查设备权限，或把用户加入 `input` 组 / 安装常见手柄 udev 规则
  （如 `game-devices-udev` 或 Steam 的 udev 规则）。AppImage 本身不改变系统输入权限。
- **Windows 映射工具注意**：若用 Steam Input、DS4Windows 等把手柄模拟成 Xbox 手柄，
  Chromium 暴露的 `gamepad.id` 会变成 Xbox/虚拟设备（vendor 不再是 `054c`），
  官方网页会按 Xbox 手柄上报；想按 PlayStation 类型识别，请关闭映射、让手柄以原生设备接入。
- 使用提示：手柄连接后需要**按一下任意按键或推动摇杆**，Chromium 才会向网页暴露手柄
  （Gamepad API 的用户手势要求）；并且窗口需要保持焦点，Chromium 不会在窗口失焦时
  向网页投递手柄输入。官方网页每秒轮询一次手柄类型，按下后会自动切换到手柄模式。
- 自动化冒烟只检查 `navigator.getGamepads` 在 Electron 中可用（`gamepad_api=true`），
  CI 环境没有实体手柄，真实手柄按键、震动/力反馈、各型号兼容性仍需实机验证。

## 用户数据目录

数据文件夹 `data` 放在主程序同目录，不写入系统盘的用户目录：

- Windows：解压后 `<CloudWuwaDesktop.exe 所在目录>\data`
- Linux（tar.gz）：解压后 `<CloudWuwaDesktop 所在目录>/data`
- Linux（AppImage）：`<AppImage 文件所在目录>/data`（AppImage 内部挂载目录只读且临时，
  因此放在 `.AppImage` 文件旁边）

主程序所在目录需要可写（不要解压到 `C:\Program Files` 等受保护目录）。
本地 `electron .` 开发运行时数据放在项目根目录 `data/`。
`data` 中存放 `settings.json`（保存所选分辨率档位和全屏状态，如
`{"resolution": "1080p"}` 或 `{"resolution": "1080p", "fullscreen": true}`）、
Chromium 缓存与登录态。删除 `data` 目录即可重置设置和登录态。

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
<https://mc.kurogames.com/cloud/>，轮询 `#app` 挂载子节点（最多 15 秒，整体超时 60 秒），写出：

```text
init_ok=1
navigation_ok=1
app_mounted=true
gamepad_api=true
menu_ok=true
data_dir_ok=true
fullscreen_ok=true
user_data=...
url=...
title=...
resolution=1080p
content_size=1920x1080
resolution_tiers=720p:1280x720,900p:1600x900,1080p:1920x1080,1200p:1920x1200,2160x1440:2160x1440,1440p:2560x1440,3440x1440:3440x1440,2160p:3840x2160
resolution_tiers_ok=true
electron=...
chrome=...
platform=win32|linux
arch=x64
exit_code=0
```

CI 要求进程退出码为 0，且 `init_ok=1`、`navigation_ok=1`、`app_mounted=true`、
`gamepad_api=true`、`menu_ok=true`、`data_dir_ok=true`、`fullscreen_ok=true`、
`content_size=1920x1080`、
`resolution_tiers_ok=true`，并核对 `resolution_tiers` 与全部 8 档字面值一致
（冒烟会先给窗口挂上菜单栏，再依次切到全部 8 档并核对内容区实际尺寸（DIP），
同时检查「分辨率」子菜单为 8 个单选项（当前 1080P 选中）+ 分隔线 + 未勾选的
「全屏」复选框，且「刷新页面」紧邻「分辨率」之后，并核对 `userData` 位于
主程序同目录的 `data`；随后通过窗口辅助函数进入原生全屏，再切回当前档位，
核对已退出全屏且内容区恢复该档位尺寸），出现 `init_ok=0`、`timeout=1` 或
非零退出码即失败。
冒烟不点击菜单，菜单点击交互、Alt 唤出菜单栏、刷新按钮实际重载、登录弹窗、
云游戏串流、实体手柄、单实例等仍需实机验证。

本地开发（非 CI 构建）参考：`npm ci`、`npm start`、`npm run smoke`、
`npm run dist:win`、`npm run dist:linux`。

## 图标

应用图标使用云·鸣潮官方站点 logo
<https://mc.kurogames.com/cloud/assets/logo-53be63c5.webp>（96×96），
已转成 `build/icon-source.png` 提交在仓库中。`tools/make-icon.ps1`
（Windows PowerShell 5.1+）从它生成 `build/icon.ico`
（16/24/32/48/64/128/256 多尺寸 32bpp DIB）和 `build/icon.png`（512×512），
分别供 electron-builder 的 Windows / Linux 目标使用。

## 版本号约定

`0.x.y`：首位 `0` 暂时不动；新增功能次位 +1，修复/小改动末位 +1。
当前版本写在 `package.json` 的 `version`，workflow 与发布说明均从此读取。
