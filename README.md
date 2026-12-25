# 云·鸣潮桌面端（非官方）

用 Windows 原生窗口 + WebView2 把官方云·鸣潮网页版（<https://mc.kurogames.com/cloud/>）包成一个桌面客户端的轻量外壳，模仿「云·原神」那种独立桌面客户端的使用体验。

本程序只承载官方网页：登录、账号、计费（库币 / 畅玩卡等）、画质、排队、云存档全部由官方网页与服务器提供，不修改、不代理、不拦截任何数据。**非官方项目，与库洛游戏无关联。**

## 功能

- 独立桌面窗口打开官方云·鸣潮网页版，独立的 WebView2 用户数据目录，持久保存登录态与缓存
- 页面里 `window.open` 打开的登录、充值、活动等页面用应用内小窗承载（与主窗口共享登录态），不会把登录窗口丢给系统浏览器
- 官网首页、App Store、APK 下载、备案等外部链接交给系统默认浏览器
- 快捷键：`F11` 全屏（无边框铺满当前显示器）、`Alt+←` 后退、`F5` 刷新、`F12` / `Ctrl+Shift+I` 开发者工具
- 网页内 HTML5 全屏（如云游戏画面全屏）自动铺满显示器，退出全屏后恢复原窗口
- 单实例：重复启动会唤回已有窗口，而不是再开一个
- 运行时阻止系统息屏/睡眠（防止挂机断连），退出时恢复
- 记住窗口位置、大小与最大化状态
- 缺少 WebView2 Runtime 或初始化失败时给出提示与官方下载入口；首次加载失败可重试

## 快捷键

| 按键 | 作用 |
| --- | --- |
| `F11` | 切换全屏 / 退出全屏 |
| `Alt+←` | 后退 |
| `F5` | 刷新 |
| `F12` 或 `Ctrl+Shift+I` | 打开/关闭开发者工具 |

## 系统要求

- Windows 10 / 11 x64
- .NET Framework 4.8（Windows 10 1903+ 与 Windows 11 自带）
- Microsoft Edge WebView2 Runtime（Windows 11 一般自带；缺失时程序会提示，可从 <https://go.microsoft.com/fwlink/p/?LinkId=2124703> 安装）

## 下载与运行

从 [Releases](../../releases) 下载 `cloud-wuwa-desktop-<版本>-win64.zip`，解压后直接运行 `CloudWuwaDesktop.exe`。

压缩包里同级目录需要保留 `CloudWuwaDesktop.exe.config`、`Microsoft.Web.WebView2.*.dll` 以及 `runtimes\win-x64\native\WebView2Loader.dll`，请勿单独只拷 exe。

## 数据目录

- 设置（窗口位置/大小）：`%LOCALAPPDATA%\CloudWuwaDesktop\settings.ini`
- 登录态与网页缓存：`%LOCALAPPDATA%\CloudWuwaDesktop\WebView2\`
- 删除 `WebView2` 目录可重置登录与缓存（等同于退出登录并清缓存）；卸载时删除整个 `CloudWuwaDesktop` 数据目录和程序目录即可

## 开发与构建

- 代码：C# WinForms（.NET Framework 4.8）+ `Microsoft.Web.WebView2`
- 编译、冒烟测试与打包只在 GitHub Actions 上做：在 Actions 里手动运行 `windows-build` 工作流（`workflow_dispatch`）
  - `dotnet build` 后以 `--smoke-test <文件>` 启动程序，验证 WebView2 初始化并加载官方站点
  - 产物是 `cloud-wuwa-desktop-<版本>-win64.zip`，并更新滚动预发布 `ci-latest`
- 图标由 `tools/make-icon.ps1` 生成到 `src\CloudWuwaDesktop\Assets\app.ico`

## 版本号

- 当前 `0.1.x`：新增功能次位 +1，修复或小改动末位 +1（首位 0 暂不变）
