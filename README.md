# Cloud Wuthering Waves PC Client

云·鸣潮（云游戏）Windows 桌面客户端：在独立窗口中登录并串流游戏画面，支持键鼠、手柄与画质切换。本项目为非官方客户端。

## 下载与启动

从 [GitHub Releases](https://github.com/lj5645/cloud-wuthering-waves-pc-client/releases/tag/direct-stream-latest) 下载最新版本。

- 桌面版（推荐）：`cloud-wuthering-waves-pc-client-<版本>-win-x64.zip`
- 命令行诊断版（可选）：`cloud-wuthering-waves-pc-client-cli-<版本>-win-x64.zip`

使用步骤：

1. 将压缩包解压到有写入权限的目录（不要放在 `Program Files` 等只读目录）。
2. 双击 `CloudWutheringWavesPCClient.exe`。
3. 如果 Windows SmartScreen 提示“已保护你的电脑”，点「更多信息」→「仍要运行」。

## 登录

1. 输入手机号，点「获取验证码」，填写短信验证码，勾选同意协议后点「登录」。
2. 如果提示需要 GeeTest 验证码：先到官方云·鸣潮页面完成验证，再展开「验证码参数（GeeTest v4）」，按界面提示填入后重试。
3. 已有登录信息时，可展开「导入已有登录信息」，粘贴或选择 `session.json` 导入。
   - 登录成功后的会话保存在 `data\session.json`，下次启动会自动识别，无需重复登录。
   - 旧版本 `%USERPROFILE%\.cloud-wuwa-direct\session.json` 不再自动读取，请用「从文件导入...」导入一次。
   - **不要**把 `data\session.json` 发给任何人，里面有账号凭据。

## 开始游戏

1. 登录后可选择分辨率和画质（超清/均衡）；扣费方式与区服选择策略按官方账号逻辑自动处理，无需手动设置。
   - 「超清动态码率（实验）」默认向云端申请 10000–100000 kbps 动态范围（首帧发送上限 100000 kbps / 下限 10000 kbps，由云端按画面复杂度自动升降）；可切回官方默认（5000–10000 kbps，约 40MB/分钟）。仅超清档生效，云端是否接受高码率取决于服务端；若未生效或画面异常请切回官方默认，日志中的 `BitrateChange` 与底栏实时带宽可观察实际码率。
   - 「画质增强 Beta」为本地 WebGL2 实时锐化开关，需要显卡硬件加速 WebGL2；软件渲染或性能不足时会自动关闭并回退原画，默认关闭。
   - 「刷新时长」可更新剩余游戏时长。
2. 点「开始游戏」，等待云端下发；启动成功后启动器会自动隐藏并打开独立的游戏窗口。
3. 关闭或退出游戏窗口后，启动器会自动重新显示。

## 游戏窗口操作

- 游戏窗口默认锁定鼠标并隐藏光标，可直接用键鼠控制游戏。
- 按 **Win+Shift** 释放鼠标并显示光标；再按一次 **Win+Shift**，或用左键点击游戏画面，会自动重新锁定。
- `Esc`（游戏菜单）和 `Alt`（显示游戏内光标）会原样发送给游戏；`F11` 切换游戏窗口全屏。
- 底部工具栏提供「停止并关闭」「全屏」「画质」；最右侧显示实时串流带宽（按实际接收字节计算，单位 MB/s），例如 `带宽：0.82 MB/s`。
  - 官方仅有「超清」（5–10 Mbps）和「均衡」（2–8 Mbps）两档码率，最高档「超清」上限为 10 Mbps（约 1.2 MB/s），与分辨率无关；云端会按网络状况自适应调整，显示低于 1 MB/s 属于对应档位的正常范围。
- 切换画质前，先按 **Win+Shift** 释放鼠标，再点击底部工具栏按钮。
- 游戏内请求复制文本时会自动写入系统剪贴板；游戏请求退出时会显示确认窗口。
- 支持标准手柄（Xbox / PlayStation），连接后可直接使用。

## 日志与排错

- 所有本机数据都在 exe 同目录的 `data` 文件夹中：
  - `data\session.json`：登录会话（**请勿分享**）
  - `data\logs\app.log`：运行日志
- 遇到黑屏、卡在“等待游戏画面”、卡顿、无法操作等问题，请提供脱敏后的 `data\logs\app.log`；日志中的 `[网络]` 行会记录接收带宽、云端码率、视频丢包率、丢帧与 RTT，`[ping]` / `[score]` 行会记录测速节点延迟与区服延迟排序。
- 请勿发送 `session.json`、token、手机号、短信验证码、剪贴板内容或未脱敏的完整日志。

## 命令行诊断版（可选）

CLI 版适合排查登录、云端下发、信令或流媒体问题，不提供游戏窗口内的键鼠操作。解压后双击 `CloudWutheringWavesPCClient.exe` 进入交互模式，输入 `help` 查看全部命令；常用命令包括 `conf --json`、`login send-code`、`login verify`、`wallet`、`nodes`、`start --dry-run`、`start`、`cancel`。
