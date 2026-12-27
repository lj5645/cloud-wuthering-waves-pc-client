# Cloud Wuthering Waves PC Client

本仓库主分支为直连桌面端。**0.3.1 起是一个可直接双击运行的 Electron
桌面窗口程序**（当前版本 0.3.19）：不用套官方网页，也没有命令窗；在界面里登录/导入本机会话、
查看时长、选分辨率与帧率，点「开始游戏」后由 Chromium 原生 WebRTC + WebSocket + DataChannel
直连云·鸣潮云端，用 `<video>/<audio>` 播放游戏画面与声音，并发送键鼠输入。命令行（`cli.mjs`）
仍保留用于排查问题，但不再是主要使用方式。所有本机会话、设置、缓存与运行日志都保存在主程序
目录下的 `data` 文件夹内，不使用 `%USERPROFILE%` / `%APPDATA%` 下的默认路径；运行日志只写入
`data\logs\app.log`，启动器和游戏窗口都不再显示日志面板、日志按钮或日志抽屉。0.3.4 补齐官方
`protoVersion` 流程的 `LocalIm` / `ChannelType` 主通道注册与首帧 `intercept_app` 通知；0.3.5
补齐官方宿主消息层（`DataToGameWithKey`、`BusinessData` 确认、`PipeState=1` 预登录、首帧设置）；
0.3.6 拆分为启动器窗口与独立游戏窗口，移除 Pointer Lock，Esc/Alt 原样发送给游戏，登录改为官方
H5 风格紧凑卡片；0.3.7 将提示移到固定 48px 底部工具栏、按启动器设置的分辨率贯穿全部游戏协议、
隐藏服务器 IP/端口且仅显示区服/线路标签。

0.3.19 项目改名：
- 项目名改为 **Cloud Wuthering Waves PC Client**（中文：云鸣潮PC客户端）：GitHub 仓库与包名为
  `cloud-wuthering-waves-pc-client`，Windows 主程序/启动器为 `CloudWutheringWavesPCClient.exe`，
  原生鼠标辅助程序为 `CloudWutheringWavesMouseLock.exe`，GUI 产物为
  `cloud-wuthering-waves-pc-client-0.3.19-win-x64.zip`（CLI 版文件名另加 `-cli`）。
- 运行逻辑与界面功能与 0.3.18 相同；旧版本保存的本地设置 key 与旧环境变量仍兼容读取。

0.3.18 仓库整理：
- **直连桌面端设为主项目**：原 `experiment/direct-stream/` 下的应用移至仓库根目录并作为 `master`
  主分支内容；旧的 Electron 官方网页外壳项目（`electron/`、旧根配置/锁文件、`tools/`、
  旧的 `.github/workflows/build.yml`）与旧 `ci-latest` 发布已删除。
- 本版仅调整仓库结构、CI 路径和版本号，应用功能与 0.3.17 相同。

0.3.17 精简右下角状态并新增实时网速显示：
- **底栏状态瘦身**：右下角不再显示线路类型（只显示区域名，如「区服 B」「云端游戏服务器」）、画质/帧率/
  超分状态、键鼠/光标/鼠标锁定状态，以及 `#inputHint` 的 Win+Shift、Esc/Alt、F11 提示胶囊（HTML/CSS/
  渲染逻辑均移除；键位与 Esc/Alt 透传行为不变）；只保留区域名、画面/数据通道等待或已连接、等待确认退出
  等极简状态。覆盖层、进度与日志仍保留「区服 + 线路类型」标签。
- **实时带宽显示**：底栏最右侧新增 `#stageNetSpeed`，显示 `带宽：X.XX MB/s`。每 1000ms 调用
  `RTCPeerConnection.getStats()`，汇总所有 `inbound-rtp` 视频流（主码流/RTX/Simulcast）的
  `bytesReceived` 实际字节增量，除以实际经过时间得到接收速率；**不使用画质档位估算，也不从配置码率
  换算**。采样方式与官方 SDK `WebrtcStat` 每秒读取 `inbound-rtp` 视频 `bytesReceived` 的做法一致；
  无可用统计时显示 `-- MB/s`，计数器回退/重连时重新建立基线。
- **测试与文档**：新增 `src/network-speed.mjs` 与 `test/network-speed.test.mjs`（视频流汇总、音频/
  非入站过滤、字节差速计算、计数器/时钟回退重置、占位格式）；`test/server-label.test.mjs` 增补
  `formatServerRegion`；`test/gui-package.test.mjs` 更新底栏/状态静态断言并移除旧提示断言；版本与
  发布说明更新到 0.3.17。
- **未验证**：离线单测/静态断言与 Electron 离线冒烟不覆盖真实 WebRTC 视频流；真实账号下底栏网速
  数值与官方页面显示对照、切换画质后的即时变化与长时刷新稳定性**尚未实机确认**。

0.3.16 根据实机反馈继续修复鼠标锁定、点击与滚轮输入：
- **非焦点不发送视角移动**：新增 `isGameWindowFocused()`（`document.hasFocus()` 且页面未隐藏），对 DOM
  `mousemove`、主进程转发的 Raw Input `mouse-delta`、`requestAnimationFrame` 待发鼠标移动与滚轮全部加焦点
  门禁；窗口失焦/隐藏时清空待发鼠标移动并释放已按住的键鼠状态。鼠标经过非焦点游戏窗口不再转动视角。
- **点击游戏画面自动锁定**：未锁定且鼠标锁定可用时，左键点击 `<video>` 的实际画面区域（扣除黑边与底部工具栏，
  `isPointInGameVideoContent`）会先发送这次点击，再自动 `setMouseLockState(true)` 重新锁定；点击工具栏/
  面板不触发，Win+Shift 切换仍可用。
- **光标持续居中、解锁在画面中心**：原生辅助程序在相对模式下每个 8ms tick 都重新居中系统光标（`SetCursorPos`），
  不再让光标漂到限位边缘；显式 `release` 时先在原矩形中心居中再 `ClipCursor(NULL)`，因此 Win+Shift 释放瞬间
  光标出现在游戏画面中心。辅助程序 `lock` 增加 `relative|absolute` 模式：云端 `OnCursorData show`（菜单/光标）
  时使用 absolute 只限位、不居中、不采集 Raw Input，渲染进程在主进程/辅助程序间同步模式。
- **滚轮**：`normalizeWheelValue` 优先使用标准 `WheelEvent.deltaY`（负值上滚 → +120、正值下滚 → -120），
  旧 `wheelDelta`/`detail` 仅回退；滚轮监听从 `<video>` 改为聚焦的 `window`（`passive:false`），锁定相对模式
  下窗口内任意位置都发送 MOUSE_WHEEL 515；非相对模式仍要求事件目标是游戏画面并更新绝对坐标；失焦时忽略。
- **测试与文档**：`browser-input.test.mjs` 增补 `deltaY` 优先/回退用例；`gui-package.test.mjs` 增补辅助程序
  相对/绝对模式、持续居中、释放居中、焦点门禁、点击自动锁定、window 滚轮监听的静态断言；版本与发布说明
  更新到 0.3.16。
- **未验证**：上述修复仅经离线单测/静态断言与 Electron 离线冒烟，真实 Windows 桌面运行下的焦点切换、点击自动
  锁定、连续居中/解锁位置与滚轮翻页效果**仍待实机确认**。

0.3.15 加入官方「画质增强 Beta」入口及本地 WebGL2 超分实现：
- **官方开关条件**：按静态核对结果，只有云端 `sdkData.qualityEnhancement === 1`（严格数值 1）、且当前环境可用
  WebGL2 时才视为可用；检测日志只写允许/WebGL2/本地超分布尔状态，不记录 `sdkData` 或任何凭据。官方远程配置
  `srsrender-config` 在核对时返回 404，因此**没有复刻官方加密 shader/解密/colorEnhance 3/4 级配置**，而是用
  本地 WebGL2 shader 实现 5-tap 高斯反锐化（sigma 1.2、sharpen 0.75、stride 1、阈值 2/255，参数与官方默认值同名对齐）。
- **渲染方式**：保留原 `<video>` 作为解码/输入/音频源，在其上叠加 `<canvas id="gameCanvas">`，用
  `requestVideoFrameCallback`（不支持时回退 `requestAnimationFrame`）把当前视频帧上传到 WebGL2 纹理并做交叉
  高斯模糊 + 亮度门控反锐化；原 `<video>` 保持可见并在其下继续播放/上传帧（不隐藏，避免部分环境
  `requestVideoFrameCallback` 停发），首帧成功后才显示不透明 canvas 完全覆盖原视频；初始化/绘制/上下文丢失
  失败时立即隐藏 canvas 并回退原画，不影响键鼠坐标、音频与连接。
- **入口与持久化**：启动器「启动设置」新增「画质增强 Beta」复选框（写入 `localStorage` 设置的
  `superResolution` 字段并随启动 options 带入游戏窗口）；游戏窗口在画质面板内增加「画质增强 Beta（本地 WebGL2 超分）」
  开关，仅在云端允许且 WebGL2 可用时显示，鼠标锁定期间禁用/变淡；按 Win+Shift 释放鼠标后可切换。勾选保存后
  下次进入游戏画面（`playing`）自动开启一次；切换结果经新 IPC `game:report-super-resolution` 同步主进程本次启动
  options 与启动器复选框/保存设置。失败自动关闭并报告 false、清除保存偏好；重连拆除传输时停止渲染并回退原画，
  画面恢复后按保存偏好重新自动开启。
- **测试与文档**：新增 `src/super-resolution.mjs` 与 `test/super-resolution.test.mjs`（支持矩阵、严格布尔归一化、
  高斯核对称/归一化、shader 自包含及 `FrameEnhancer` 假 WebGL2 启动/绘制/停止/上下文丢失/失败回退），并扩充
  `test/gui-package.test.mjs` 静态断言；版本与发布说明更新到 0.3.15。
- **未验证**：本地超分仅在离线单测/静态断言中覆盖，**尚未在真实账号（`qualityEnhancement=1` 是否实际下发）、
  真实游戏画面与真实显卡驱动上验证**；它不是官方加密 shader/远程配置，画质提升幅度与性能开销以实机为准，
  CI 也不测试 GPU 渲染。官方远程 shader/colorEnhance 3/4 级行为未实现。

0.3.14 补齐官方宿主消息中与剪贴板、退出确认和服务器消息相关的可处理项（静态核对官方 5.15.2 SDK 与当前网页前端）：
- **`ClipBoardCopy` 剪贴板写入**：带 key 的消息 `ClipBoardCopy` 按官方解析 UTF-8 JSON `{CopyText:"..."}`，经安全预加载
  `writeClipboardText` → 主进程 `game:write-clipboard`（仅接受游戏窗口、校验 `isGameAppFrame`、上限 1 MiB）写入系统
  剪贴板；空内容/超长/格式错误忽略，日志只记录来源与结果/错误类型，**绝不记录复制内容**。同时补齐官方服务端→客户端
  剪贴板路径：`ClipBoard`（`arg` 为文本）、`OnOthers` 子类型 `clipboard`（`arg1` 为文本）和裸游戏数据
  `ARM_CLIP_DATA0`（前缀后原文），统一剥离 NUL、限制长度、去重记录结果。本版不实现反向读取系统剪贴板。
- **`ExitGame` 退出确认**：按官方 `ExitGame` 解析 JSON `Content`（解析失败或无内容时回退「退出游戏」），显示不可被其他
  状态覆盖的覆盖层确认卡片「退出游戏」；确认前暂停键鼠/手柄输入、释放按键、释放鼠标锁定并保持画面内光标，点击
  「退出游戏」复用现有停止/关闭流程（发送 `EXIT` → 关闭游戏窗口 → 启动器重新显示）。若期间发生断线/重启/画面事件，
  不会隐藏或替换该确认卡片；云端 `exit` 仍可直接结束。
- **`ServerMessage` 结构化日志**：按官方 `messageDetail` 取 `[arg, arg1, arg2]`，日志写去重后的
  `云端消息 ServerMessage：f1=...，f2=...，f3=...`（单字段清洗控制字符并截断 160 字符，无内容为空）；官方页面本身
  不展示该消息，本版同样只记录不弹 UI。`OnAuthResult` 与 `ginput_level` 在当前官方 SDK（5.15.2）中未定义具体语义
  （底层 `WGC_AUTH_RESULT` 在官方 `on_message` 中为空操作），因此继续保持安全字符串清洗后的去重日志，不臆造认证流程。
- **测试与文档**：扩充 `browser-protocol`（`parseGameMessageJson`、`ServerMessage`/`ClipBoard`/`OnOthers clipboard`/
  `ARM_CLIP_DATA0`）与 `gui-package` 静态断言（主进程 IPC 角色校验、长度上限、不记录内容、退出确认门禁），版本与
  发布说明更新到 0.3.14。
- **仍待实机验证**：`ClipBoardCopy` 在真实游戏内点击复制是否写入系统剪贴板、`ExitGame` 真实触发与退出后返回启动器、
  `ServerMessage`/`ClipBoard`/`OnOthers clipboard`/`ARM_CLIP_DATA0` 真实下发均仅经离线单测与静态断言，尚未在真实
  账号下确认；`OnAuthResult`/`ginput_level` 仍只记录不处理。

0.3.13 按官方 SDK 静态逻辑补齐游戏内连接恢复与输入外设支持（均只在 Electron GUI 生效；CLI 诊断端保持旧逻辑）：
- **断线自动重连**：游戏已开始（收到过画面）后 WebRTC/ICE 失败或数据通道关闭时，不再直接退出游戏窗口，而是按官方
  `reconnectServer` 策略自动重连：最多 10 次、每次连接限时 5 秒、间隔 `1000×min(次数+1,5)` 毫秒
  （1/2/3/4/5/5… 秒）、从本轮中断起 60 秒窗口；断线拆除旧传输时不发送 `EXIT_BYTES`，保留待确认应用数据与
  Fe 计数。若 `sdkData.gsIpList` 有单线模型多条线路则重连前轮换到下一条线路（界面/日志只显示
  「线路 x/y · 类型」不显示 IP）。重连成功后按官方流程在当前通道依次发送 `LocalIm → ChannelType`，并在
  `protoVersion` 时因 `gameStarted && gsmToken` 改发 `authV2(SDPInfo)` + `auth(gsmToken, codecType, userId)`
  代替 `PackedData`（不记录令牌）；画面恢复播放后恢复首帧设置、手柄轮询与输入（手柄连接/状态重置后重新发送）。重连期间输入暂停并显示进度
  覆盖层（「停止并关闭」可随时终止）；失败耗尽后显示「重连失败」覆盖层，可点「重试连接」重新开始一轮或退出。
- **云端 GameRestart**：按官方解析 v1 `GameRestart`（`arg` 必须含 `-` 才拆成 code/message，否则忽略）与
  V2 `GameRestartV2`（`arg=code`、`arg1=message`）。收到后暂停输入、记录 code/message、显示「云端正在重新启动
  游戏」覆盖层并等待最多 5 分钟；满足「开始超过 2 秒、视频解码帧数相对基线增加且最近 1 秒仍在推进」才记录
  `云端重启成功` 并隐藏覆盖层；超时显示官方「云游戏启动超时」提示。成功回复 `RestartGame` 会清除请求超时；
  另保留可复用的 `RestartGame` 发送辅助（本版不新增界面按钮）。
- **keepLive / NoInputNotify**：`keepLive` 不向云端回包，仅按加载中/游戏已开始去重记录；收到
  `NoInputNotify` 时保留提示并标记，若 `noInputTotal <= noInputTime + 30` 且当前允许发送游戏输入，则按通知
  time/total 去重自动在当前 DataChannel 发送 `CtrlMsg` 保活键（`device=999`），并写日志。
- **手柄支持（Gamepad API）**：新增纯模块 `src/gamepad.mjs`；游戏窗口用 `requestAnimationFrame` 轮询 +
  `gamepadconnected`/`gamepaddisconnected` 事件读取标准手柄，按官方规则识别 PlayStation（DS4/DS5 映射、
  Y 轴不反转、轴中心 128）或 Xbox（XInput 映射、Y 轴反转、轴中心 0），轮询做状态 diff 只发变化。按
  `gsInfo.input_ver >= 2` 使用 `CtrlMsgV2`（Xbox/PS4 连接/状态/断开编码，`InputOPDataV2`），否则使用旧
  `CtrlMsg` 状态机（按键掩码/扳机/轴变化）；重连或协议变化后重置缓存并重新发送连接/状态。解析云端
  `swap_gs_info` 的 `function.{ps4,ps5,input_ver,camera}` 并更新；`RequestGamePadDevice` 回复
  `OnGamePadDeviceChange`（当前检测类型/未连接）；`OnOthers` 的 `手柄震动` 解析 `arg1=index`、
  `arg2=weak|strong` 后经每只手柄的 `vibrationActuator.playEffect("dual-rumble")` 转发（不可用/失败去重记录）。
- **Fe 统计日志**：新增 `src/fe-stats.mjs`，按官方计数公式每 20 秒本地输出一行
  `6125 - sdtg:...,sdtgkey:...,sdtgs:...,ogd:...,ogdkey:...,sdtgbig:...,sdtgbigs:...`（计数未变化不重复），
  窗口关闭时强制输出一次；不通过 DataChannel 发送，也不做任何外部统计上传。
- **测试与文档**：新增 `test/reconnect-policy.test.mjs`、`test/fe-stats.test.mjs`、`test/gamepad.test.mjs`，
  扩充 `browser-protocol`/`browser-input`/`game-flow` 用例；README 与工作流发布说明更新到 0.3.13。
- **仍待实机验证**：真实网络断开后的 10 次重连/线路轮换/`authV2`+`auth` 恢复、云端真实触发
  `GameRestart`、`NoInputNotify` 保活是否被云端认可、`6125` Fe 日志、实体 Xbox/PS 手柄映射与震动均仅通过
  离线单测/静态断言；请在实机反馈 `data\logs\app.log` 中 `自动重连`、`authV2`、`云端通知重启`、
  `NoInputNotify`/`保活`、`手柄`/`6125 -` 片段（不要发送 `session.json`、令牌或验证码）。

0.3.12 针对实机反馈（画质切换与启动器画质选择“不生效”）重新核对官方前端/SDK 并修复：
- **官方指令与首帧时序修复**：核对官方 `WelinkCloudGame.min.js`/`modal` 后确认启动器的
  `bitRate`/`fps`/`resolution` 启动参数与 `ResetVideoBitrate`/`autoBitrateAdjust`/`SetFps` 载荷
  编码本来一致；真正可能失效的是本实验遗漏了官方首帧流程：首帧设置现在等待本机
  DataChannel 打开且 `LocalIm → ChannelType → PackedData` 握手完成后再发送（2.5 秒兜底、
  发送失败 1.5 秒重试，避免过早标记已发送）；首帧后按官方 `gsProxyHeartBeat` 每 1 秒发送
  `SimpleCmd {cmd:"SDKHeartBeat"}`；解析云端 `BitrateChange`（bitrate/codecType/分辨率）并
  写日志，编码不一致只记录不自动重连；主进程日志额外输出不含凭据的云端启动参数。
- **画质/FPS 控件移到底部 48px 工具栏**：`#stageQuality` 与新增 `#stageFps` 放入
  `.stage-toolbar`（不再覆盖视频右上角），面板向上弹出，工具栏仍固定 48px 且不参与窗口尺寸
  与鼠标锁定矩形计算。画质按钮即使点击当前档位也会按官方 `setBitrateRange` 重新下发；
  官方当前前端可见标签为「超清」(SD/1, 10000/5000)/「均衡」(HD/2, 8000/2000)，
  并非「标准/高清」，本版保留官方标签并注明 SD/HD。官方前端 store 默认档位是 2（均衡），
  本实验仍按 0.3.10 的要求默认档位 1（超清）；如要与官方默认完全一致可手动在启动器选均衡。
- **游戏内 FPS 30/60 实时切换**：工具栏新增「帧率：60帧 ▾」按钮与 30帧/60帧选项，
  按官方 `setFps(d)` 在当前 DataChannel 发送 `SimpleCmd SetFps`（String arg），不重连；
  同步更新本次启动 options、游戏窗口状态栏，并经 `game:report-fps` →
  `window:event {type:"game-fps"}` 同步启动器 `#optFps` 并保存设置。启动器此前只在启动时
  携带 FPS，现已可选择 30/60 并在游戏内实时切换。
- **仍待实机验证**：上述改动通过离线单元测试与 Electron 离线冒烟，但真实账号下云端是否采纳
  首帧/实时画质与帧率切换、窗口内交互仍需实机确认；请反馈 `data\logs\app.log` 中
  `云端启动参数已生成`、`SDKHeartBeat`、`BitrateChange`、`ResetVideoBitrate`、`SetFps` 片段。

0.3.11 将鼠标锁定解锁/重新锁定快捷键由 `Win+Shift+Alt` 改为 `Win+Shift`（去掉 Alt）：
- 同时按下 `Win+Shift` 两个键的瞬间切换锁定/释放，无需长按；释放时立即解除系统光标限位并在
  视频画面内显示系统光标，再按一次立即重新锁定并隐藏。
- `Ctrl` 与 `Alt` 都不参与组合键：Ctrl 组合键和单按 Alt（游戏内显示鼠标）原样发送给游戏，
  Esc（游戏菜单）保持不变，F11 仍仅切换游戏窗口全屏。画质按钮（0.3.12 起位于底部工具栏）
  与全部提示文字同步为「按 Win+Shift 释放鼠标」；0.3.10 的默认超清与实时画质切换不变。

0.3.10 为游戏内实时画质切换（默认超清）：
- **默认画质改为「超清」**：官方前端画质面板把档位 1 显示为「超清」（UI key `SD`，码率上限/下限
  10000/5000 kbps，约 40MB/分钟），档位 2 显示为「均衡」（`HD`，8000/2000 kbps，约 24MB/分钟）。
  旧版默认用档位 2，导致进入游戏偏糊；0.3.10 起启动器「画质」默认「超清」，启动器/CLI
  `--bitrate-gear` 默认 1。旧 `localStorage` 中隐含的档位 2 会自动迁移为 1 一次（写入
  `settingsSchemaVersion: 2`；迁移后手动选回「均衡」会保留）。
- **画质按钮（0.3.10/0.3.11 在视频右上角，0.3.12 起移至底部工具栏）**：新增「画质：超清 ▾」按钮与
  「画质选择」面板（超清 / 均衡），固定 48px 底部工具栏与分辨率/锁定矩形计算不变。流已播放、
  DataChannel 打开且首帧设置已发送后显示；鼠标锁定（相对模式）时按钮变淡、选项禁用并收起面板，
  按一次 **Win+Shift** 释放鼠标并在画面内显示光标后即可点击。
- **按官方流程实时切换，不重连**：官方宿主页面切画质只调用 `setBitrateRange(lower, upper)`，
  SDK 在当前 DataChannel 依次发送 `ResetVideoBitrate(新上限)` → `autoBitrateAdjust(新下限)`，
  无需重连、重新建 PeerConnection、重发 `intercept_app` 或 `SetFps`/`SetGameResolution`。
  切换后游戏窗口通过新 IPC `game:report-quality` 通知主进程更新本次启动 options 并转发
  `window:event {type:"game-quality"}` 给启动器，启动器同步下拉框并保存设置。
- 官方「画质增强 Beta」是客户端超分/后处理开关，与超清/均衡码率档位是两件事；0.3.10 当时未实现，
  0.3.15 已加入本地 WebGL2 版（需云端 `qualityEnhancement=1` 且支持 WebGL2，见上文 0.3.15 说明）。

0.3.9 根据实机反馈（0.3.8 的居中锁定和视角转动已正常）继续修复：
- **解锁快捷键改为 `Win+Shift+Alt`**（0.3.11 起进一步改为 `Win+Shift`）：避免原 `Ctrl+Alt`
  中的 Ctrl 与游戏内快捷键冲突；`Ctrl` 恢复原样发送给游戏。Win+Shift+Alt 在三个键按下的瞬间切换锁定（无需长按），
  释放时立即解除系统光标限位，并在视频实际画面内立刻显示系统光标（即使云端 `OnCursorData`
  仍为 `hide`，不必把鼠标移到画面外才看见）；再按一次立即重新锁定/隐藏光标。
- **移除启动器大段说明**：删除启动器面板底部从“启动器只负责登录与启动”到“运行日志只写入
  程序目录 data\logs\app.log”的整段提示文字；底部工具栏仍保留一行状态/快捷键提示（更新为
  `Win+Shift+Alt`，0.3.11 起为 `Win+Shift`）。

0.3.8 针对实机反馈继续修复：
- **重做默认鼠标锁定（解决视角转不动）**：0.3.7 用 `ClipCursor` 限制系统光标后，系统光标到达
  限制边缘就无法继续产生移动，导致游戏视角卡死。0.3.8 的 `native/MouseLock.cs` 改为隐藏窗口
  **Raw Input（`WM_INPUT`，`RIDEV_INPUTSINK`）** 按 8ms 批次读取鼠标相对位移 `dx/dy`，经 stdout
  `delta <dx> <dy>` 发给主进程，再以 `mouse-delta` 事件转给游戏窗口；游戏渲染进程用
  `updateLockedMouseState` 把批量位移拆成每步 ±127（官方单事件上限）并持续累加官方所需的
  `mouseX/mouseY` 相对位移，因此系统光标即使被限制在画面边缘，相对输入仍不断流、视角可以
  继续左右上下旋转。锁定/画面区域变化时把系统光标**居中并限制在视频实际内容矩形内**
  （由渲染进程按 `getGameVideoContentRect` 计算，扣除 48px 底部工具栏与 letterbox 黑边，再以
  归一化比例发给主进程/辅助程序），不再把游戏画面下方工具栏算进锁定区域。0.3.8 曾使用
  Ctrl+Alt 释放/重新锁定（0.3.9 改为 Win+Shift+Alt，0.3.11 起改为 Win+Shift，并在释放瞬间显示画面内光标），Esc/Alt
  原样发送、F11 游戏窗口全屏保持不变。
- **日志只落盘不显示**：移除启动器运行日志卡片/清空按钮，移除游戏窗口的「运行日志」按钮和
  日志抽屉；`logLine` 只脱敏追加到 `data\logs\app.log`。
- **启动器不再全屏并自动让位**：移除启动器右上角「全屏 (F11)」按钮和相关全屏逻辑，启动器
  永远不进入全屏（F11 仍只作用于游戏窗口）。启动器发起游戏后，在独立游戏窗口 `ready-to-show`
  时自动隐藏；游戏窗口关闭、正常退出或渲染进程异常退出后，启动器自动重新显示并获得焦点。
- **区服标签清理**：线路回退/异常标签只显示干净的「首选线路」，不再出现“运营商探测异常”等
  长后缀；仍不显示服务器 IP/端口。

> **重要说明**
> - 这是个人学习/实验性质的原型，与库洛游戏（Kuro Games）无关，也未经官方授权。
> - 可能违反云·鸣潮的用户协议/服务条款，账号风险自负；请只用自己的账号，并确保账号有
>   合法的免费/付费时长或卡片。
> - 本原型不包含验证码绕过、外挂、注入或任何绕过风控的逻辑；需要 GeeTest v4 验证码时，
>   必须由你在官方页面正常完成后把结果参数填入界面或命令行。
> - 整套“真实账号 + 真机直播 + 键鼠输入”的链路**尚未在 CI 实测验证**（见文末“未验证项”）；
>   使用者已反馈 0.3.5“可以进游戏了”，并确认 0.3.8 的鼠标居中锁定与视角连续转动正常；
>   0.3.6 的双窗口分离/分辨率展开/Esc/Alt 直通、0.3.7 的默认锁定与隐藏地址，**0.3.11 的
>   Win+Shift 按下即释放/重新锁定、释放瞬间画面内显示光标、Ctrl/Alt 透传**，以及
>   **0.3.10 的默认超清首帧、0.3.12 的握手等待/`SDKHeartBeat` 首帧修复、底部工具栏画质与
>   30/60 帧率实时切换/启动器同步**，以及 **0.3.13 的断线自动重连/线路轮换/`authV2`+`auth`、
>   `GameRestart` 重启等待、`NoInputNotify` 保活、Fe `6125` 日志和实体手柄/震动**，以及
>   **0.3.14 的 `ClipBoardCopy` 剪贴板写入、`ExitGame` 退出确认与 `ServerMessage` 结构化日志**，
>   以及 **0.3.15 的画质增强 Beta（本地 WebGL2 超分，需云端 `qualityEnhancement=1` 且支持 WebGL2）**、
>   **0.3.16 的未聚焦忽略鼠标、点击画面自动锁定、光标持续居中/解锁居中与滚轮修复**
>   仍待真实账号实机确认。
>   离线单元测试和 Electron 界面离线冒烟（含原生鼠标锁定辅助程序 `--self-test` 与 WebRTC
>   本机协商探针）不能代替真机验证；请以实验心态使用。

## 它做什么

```
[Electron 主进程 gui/main.mjs]  ← 账号/会话与本次启动 sdkData 只在这里
  ├─ H5 手机号登录 API (sdkapi.kurogame.com/sdkcom/v2)
  │    sendPhoneCode / phoneCode / getToken -> sdkLogin 保存到本机会话文件
  ├─ 云游戏 API (cloud-game-sh.aki-game.com)
  │    Login / WalletInfo / SetRegionSelectModel / GetRegionToScore
  │    CommonStartGame / CommonQueueInfo / CancelQueue -> { sdkData, gs:{ip,port} }
  │      （gs 地址只在主进程内部用于信令/候选改写，界面与日志只显示区服/线路标签）
  ├─ 启动器窗口：只拿脱敏会话摘要、时长摘要与启动进度/结果窗口尺寸，拿不到 sdkData/target；
  │    无全屏/F11 控件；游戏窗口 ready-to-show 时自动隐藏，游戏窗口 closed（含渲染进程崩溃关闭）
  │    时重新显示并聚焦
  ├─ 游戏窗口：启动成功后自动创建，视频区域按启动器所选目标分辨率（物理像素 ÷ 显示器缩放）
  │    设置内容区，底部固定 48px 工具栏加在视频区域之外；用 screen.getDisplayMatching +
  │    显示器 workArea + 窗框尺寸计算位置，必要时等比缩小居中
  ├─ 原生鼠标锁定辅助程序（Windows，resources/native/CloudWutheringWavesMouseLock.exe）：
  │    隐藏窗口注册 Raw Input（WM_INPUT/RIDEV_INPUTSINK）按 8ms 聚合相对位移，向 stdout 写
  │    `delta <dx> <dy>`；主进程解析后以 window:event {type:"mouse-delta"} 转给游戏窗口。
  │    stdin 接收 `lock <hwnd> <left> <top> <right> <bottom> <relative|absolute>` / `release` / `quit`：
  │    锁定与区域变化时按归一化视频内容区换算屏幕像素并 ClipCursor；relative（默认）模式每个 8ms tick
  │    持续把系统光标居中在内容区中心并采集相对位移，显式 release 时先居中再解除 ClipCursor；absolute
  │    （云端光标 show）只限位、不居中、不采集；仅当前台、可见、未最小化且锁定有效时输出位移；
  │    失焦/最小化/隐藏/窗口关闭/退出自动释放限制并停止采集（不挪动光标）
  └─ IPC 按窗口角色鉴权：game:get-bootstrap 只返回给游戏窗口；game:get-login-bridge
       只返回给已成功启动的游戏窗口；game:set-mouse-lock / game:update-mouse-lock-rect /
       game:report-quality / game:report-fps / game:report-super-resolution / game:write-clipboard
       只接受游戏窗口，剪贴板写入仅写纯文本、上限 1 MiB 且不记录内容；window:set-fullscreen 只接受游戏窗口；
       窗口内无菜单，Esc/Alt 不被 Electron 拦截

[启动器渲染进程 gui/renderer.mjs?role=launcher]  ← 沙箱内，无 Node 权限，CSP 限制
  └─ 紧凑的官方风格登录卡片（本地 logo SVG）、导入会话、时长、启动设置、启动进度、
     取消启动、「切换到游戏窗口」「停止游戏」；无日志面板/按钮、无全屏控件、无大段说明文本

[游戏窗口渲染进程 gui/renderer.mjs?role=game]  ← 沙箱内，无 Node 权限，CSP 限制
  ├─ 原生 RTCPeerConnection + 本机 DataChannel("welink") + 云端 DataChannel(ondatachannel) + WebSocket 信令
  │    按官方 DISPATCH 流程：setLocalDescription 后立即提交 offer，不等待 ICE 收集、
  │    不把本机候选追加进 offer；gsUrl -> "connected to gs" -> offer -> answer(改写候选)
  │    -> READY(1s) / 心跳(2s) 走本机通道；云端指令(protoVersion/进度/业务数据)走云端创建的通道
  │    -> protoVersion -> 本机通道依次发 LocalIm -> ChannelType(主通道"501500001") -> PackedData(SDPInfo)
  │    -> 宿主业务消息：无 key 的 RequestLogin/RequestLoginPreLaunch/RequestGamePadDevice 等
  │       -> DataToGameWithKey(OnCloudGameLogin/OnCloudGameLoginPreLaunch/OnGamePadDeviceChange)
  │       带 key 的 SDKPay/InitPostWebView 等；裸非 SimpleCmd 数据回退；BusinessData/confirm 确认
  │    -> PipeState=1 或 SendResolutionByClient -> 预登录回复 + SetGameResolution
  │    -> 首帧画面等待 LocalIm/ChannelType/PackedData 握手（2.5s 兜底）后发 intercept_app
  │       + 码率/帧率/分辨率首帧设置（失败重试，3 秒后补发一次分辨率），随后每 1 秒发
  │       SDKHeartBeat；云端 BitrateChange 解析并记录
  │    -> 底部工具栏画质/帧率按钮：按官方流程在当前 DataChannel 发 ResetVideoBitrate(新上限)
  │       → autoBitrateAdjust(新下限)，或 SetFps(30/60) 实时切换（不重连），并经
  │       game:report-quality / game:report-fps 通知主进程/启动器同步下拉设置
  │    -> 画质增强 Beta（本地 WebGL2 超分）：需 sdkData.qualityEnhancement===1 且 WebGL2 可用；
  │       画面播放后按保存偏好自动开启，画质面板内可切换，叠加 <canvas> 绘制并在失败时回退原画，
  │       经 game:report-super-resolution 同步主进程/启动器复选框设置
  │    -> 剪贴板写入（ClipBoardCopy / ClipBoard / OnOthers clipboard / ARM_CLIP_DATA0）经
  │       主进程 IPC 写入系统剪贴板且不记录内容；ExitGame 显示不可覆盖的退出确认并暂停输入，
  │       点击「退出游戏」复用停止/关闭流程；ServerMessage 三字段清洗去重记日志
  │    -> 退出处理；OnCursorData 控制光标显示与自定义图标
  │    -> 断线重连（最多 10 次/每次 5s/1..5s 退避/60s 窗口，gsIpList 轮换；重连后 protoVersion
  │       改发 authV2 + auth 代替 PackedData）与 GameRestart 等待（>2s 且解码帧仍在推进）
  │    -> keepLive 仅记录不回包；NoInputNotify 剩余 <=30s 且允许输入时自动发 CtrlMsg 保活键
  │    -> 手柄轮询（rAF+事件）：CtrlMsgV2/旧 CtrlMsg Xbox/PS4 状态映射、OnGamePadDeviceChange、
  │       swap_gs_info 协议切换、OnOthers 手柄震动转发；Fe 统计每 20s 本地 6125 日志
  ├─ <video>/<audio> 原生播放 H264 + Opus（视频静音自动播放，声音走独立 <audio>）；
  │    画质增强 Beta 开启时由叠加 <canvas id="gameCanvas"> 输出 WebGL2 锐化后的画面
  ├─ 运行诊断：脱敏 SDP/候选/ICE/DataChannel/轨道/媒体事件/WebRTC 统计快照、输入包统计，
  │    只落盘到 data\logs\app.log（界面不显示日志）
  ├─ 键鼠/手柄输入：CtrlMsg SimpleCmd + InputOPData（手柄 V2 用 CtrlMsgV2/InputOPDataV2），
  │    画面播放后即可发送；无 Pointer Lock；
  │    Win+Shift 按下即切换原生鼠标画面内锁定（默认锁定/居中在视频内容区；释放时立即解除
  │    限位并在视频画面中心显示系统光标，不依赖云端光标 show；再按重新锁定并隐藏；Ctrl 原样透传）。
  │    未锁定时左键点击 `<video>` 实际画面区域会先发送点击并自动重新锁定；点击工具栏/面板不触发。
  │    锁定且云端光标非 show 时进入相对模式：忽略 DOM 绝对坐标，改由 mouse-delta 批量相对位移经
  │    updateLockedMouseState 拆成 ±127 步持续累加 mouseX/mouseY；未锁定或光标 show 时按 DOM
  │    实际画面坐标映射。窗口失焦时忽略 DOM 鼠标移动、Raw Input 转发、待发 rAF 移动与滚轮，避免
  │    非焦点悬停转动视角；滚轮监听在聚焦的 window 上并优先使用标准 deltaY 归一到 ±120。
  │    Esc（游戏菜单）与 Alt（显示光标）原样发往游戏，仅 F11 为本地全屏快捷键；
  │    界面/日志只显示服务器线路标签，不显示 IP/端口
  └─ 窗口底部固定 48px 工具栏：停止并关闭 / 全屏 (F11) / 画质（超清/均衡）/ 帧率（30帧/60帧）/
     提示与状态；面板向上弹出；画面提示不叠在视频区域，工具栏高度不参与目标分辨率计算；
     鼠标锁定时禁用并提示先按 Win+Shift 释放；无日志按钮/抽屉
```

## 目录

```
cloud-wuthering-waves-pc-client/
  package.json            Electron 桌面版配置（0.3.19，Electron 45.8.2 / electron-builder 26.18.0）
  cli.mjs                 命令行入口（保留用于诊断：conf/ping/login/wallet/nodes/start/cancel）
  gui/
    main.mjs              Electron 主进程：登录/会话/云接口/角色窗口/IPC/菜单/自定义协议/冒烟，
                          启动器自动隐藏/恢复、Raw Input 转发与 game:report-quality / game:report-fps /
                          game:report-super-resolution 同步
    preload.cjs           contextBridge 暴露最小 API（wuwaDirect，含 setMouseLock / updateMouseLockRect /
                          reportGameQuality / reportGameFps / reportGameSuperResolution / writeClipboardText）
    renderer.mjs          界面逻辑 + 浏览器原生 WebRTC/信令/DataChannel/键鼠与手柄输入（按窗口角色），
                          相对/绝对鼠标模式、视频内容区锁定矩形、点击画面自动锁定与焦点门禁、
                          底部工具栏画质/帧率实时切换、断线自动重连/线路轮换、GameRestart 等待、
                          NoInputNotify 保活、Fe 6125 日志、ExitGame 退出确认、剪贴板写入、
                          ServerMessage 结构化日志、画质增强 Beta 开关、极简底栏状态与实时带宽
    index.html            官方风格登录卡片、导入、启动器（含画质/帧率/画质增强 Beta 选项）、独立游戏舞台、
                          底部工具栏画质（含画质增强 Beta）/帧率面板页面
    style.css             深色界面、官方风格登录卡片与舞台样式（固定 48px 工具栏、向上弹出的画质/帧率面板、
                          叠加的超分 canvas）
    assets/logo-pc.svg    随程序打包的官方 H5 logo 本地 SVG（无外部脚本/引用）
  native/
    MouseLock.cs          Windows 原生鼠标辅助程序源码：Raw Input 相对位移 + 视频内容区
                          ClipCursor/持续居中、relative/absolute 模式与释放前居中（CI 用 csc 编译为 exe）
  build/
    icon.ico / icon.png   应用图标（官方 logo）
    native/CloudWutheringWavesMouseLock.exe  CI 编译产物（未入库，打包进 resources/native/）
  src/
    constants.mjs         公开的官方前端配置（H5/CLOUD/WELINK 常量、心跳/退出字节、画质档位）
    quality.mjs           官方超清/均衡画质档位、30/60 帧率选项、实时切换包顺序与旧设置迁移（0.3.10/0.3.12）
    super-resolution.mjs  画质增强 Beta 支持判定、严格布尔归一化、高斯核与 WebGL2 反锐化 shader、
                          FrameEnhancer 帧渲染/失败回退（0.3.15）
    browser-protocol.mjs  浏览器安全的 SimpleCmd/SDP/command 协议工具（0.3.13 增补 authV2/auth、
                          RestartGame、swap_gs_info/OnOthers/NoInputNotify/GameRestart 解析；
                          0.3.14 增补 parseGameMessageJson、ServerMessage/ClipBoard/OnOthers clipboard/
                          ARM_CLIP_DATA0 剪贴板文本解析）
    browser-input.mjs     浏览器安全的键鼠/手柄输入编码与鼠标状态跟踪（0.3.16 滚轮优先 deltaY；0.3.13 增补 CtrlMsgV2/
                          InputOPDataV2 与 Xbox/PS4 手柄连接/状态编码）
    reconnect-policy.mjs  断线重连官方策略常量/退避、60 秒窗口、gsIpList 轮换与清洗（0.3.13）
    gamepad.mjs           手柄设备类型识别、Xbox/PS4 映射/死区/轴换算、V2/旧版状态 diff 与震动解析（0.3.13）
    fe-stats.mjs          官方 Fe 统计公式/去重与 20 秒本地 6125 日志生成（0.3.13，不上传）
    window-layout.mjs     游戏窗口视频区/固定工具栏/窗框尺寸与显示器 workArea 等比适配计算
    server-label.mjs      区服/线路类型标签、区服区域标签与 IP/端口兜底脱敏
    network-speed.mjs     每秒采样 WebRTC inbound-rtp 视频 bytesReceived 的实际带宽计算与格式化（0.3.17）
    game-flow.mjs         主进程用的启动流程（登录云、选服、启动、排队、解析 GS）
    cloud.mjs             云游戏 API 客户端、时长/卡片选择、区服整理
    h5login.mjs           H5 登录接口、GeeTest 参数、会话文件读写
    storage.mjs           主程序目录下 data 文件夹的路径解析（CLI 与 GUI 共用）
    diagnostics.mjs       脱敏的 SDP / WebRTC 统计摘要（不输出地址、指纹、ICE 凭据）
    log-sanitize.mjs      落盘日志脱敏（JWT/Authorization/敏感字段/手机号/IP）与单行化
    protocol.mjs          Node 侧 SimpleCmd protobuf、PackedData、SDP 改写
    speed.mjs             Welink 测速配置 + WebSocket ping 节点测速
    welink-client.mjs     Node/werift 版 Welink 客户端（CLI 与旧链路使用）
    playback.mjs / relay.mjs  CLI 的 ffplay/ffmpeg 播放与本地 UDP 转发
    util.mjs              uuidV7、脱敏、sleep/abort 等
  test/                   node:test 离线单元测试（不访问网络）
  launcher/CloudWutheringWavesPCClient.cs  CLI 免安装包的 exe 启动器源码
```

## Windows 直接下载即用（推荐）

CI 工作流 `.github/workflows/direct-stream-build.yml` 在 `windows-latest` 上测试、构建并发布到
滚动预发布 `direct-stream-latest`（Actions 页也有 artifact）。

**下载 `cloud-wuthering-waves-pc-client-0.3.19-win-x64.zip`（桌面 GUI 版）**，解压后直接双击目录里的
`CloudWutheringWavesPCClient.exe`：

- 这是一个真正的窗口程序，不会再弹出命令提示符窗口。
- 包内自带 Electron 运行时，不需要安装 Node.js、FFmpeg 或任何依赖。
- 程序会把全部本机数据写到 `CloudWutheringWavesPCClient.exe` 所在目录的 `data` 文件夹（首次运行会自动
  创建），因此请把压缩包解压到有写入权限的目录；不要放在只读的 `Program Files` 下。
- 运行日志只写入 `data\logs\app.log`（界面不再显示日志面板/按钮）。如果卡在“等待游戏画面”
  或鼠标/视角异常，请把 `data\logs\app.log` 脱敏后发给开发者排查（**不要**发送
  `data\session.json`、短信验证码、token 或账号密码）。
- 未做代码签名，Windows SmartScreen 可能弹出“已保护你的电脑”；如继续请点「更多信息 → 仍要运行」。
- 想用旧的命令行诊断版可另下 `cloud-wuthering-waves-pc-client-cli-0.3.19-win-x64.zip`（自带 node.exe 与
  ffmpeg/ffplay，双击 `CloudWutheringWavesPCClient.exe` 会进入交互命令模式）。

### 界面使用步骤

1. **登录**（首次）：启动器窗口显示紧凑的官方 H5 风格白色登录卡片（本地官方 logo、手机号
   `+86` 输入框、验证码输入框与「获取验证码」、协议勾选与「登录」）。
   - 输入手机号 → 「获取验证码」→ 填短信验证码 → 勾选同意协议 → 点「登录」。
   - 若提示 `code=41000` / 需要 GeeTest v4：展开「验证码参数（GeeTest v4）」，在官方云·鸣潮页面
     完成验证后把 `lot_number`、`captcha_output`、`pass_token`、`gen_time` 填入，再重试。
   - 也可以导入已有登录信息：展开「导入已有登录信息」，粘贴本机 CLI 的 `session.json` 或包含
     `token`/`cuid`/`sdk_openid` 等字段的 JSON，或点「从文件导入...」。本机已保存的会话位于主程序
     目录的 `data\session.json`，下次打开会被自动识别，无需重复导入。CLI 若与 GUI 使用同一程序
     目录（或同一 `CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR`）会共用这份会话；独立解包的 CLI zip 有自己的
     `data\session.json`，请用「从文件导入...」选择该文件。
     旧版保存在 `%USERPROFILE%\.cloud-wuwa-direct\session.json` 的文件不再自动读取；如需沿用，
     请在界面里用「从文件导入...」导入一次。
2. **启动器**：登录成功后显示可用游戏时长（免费/付费/卡片/自动扣费方式，点「刷新」更新；
   「退出登录」会删除本机会话文件）。
3. **启动设置**：分辨率（720P–4K）、帧率（30/60）、画质（`超清` 默认，约 40MB/分钟；`均衡`，
   约 24MB/分钟；对应旧 `--bitrate-gear 1/2`）、扣费方式（自动/免费/付费/畅玩卡/体验卡）、
   区服选择策略（0/1/2）、是否启动时同步区服策略、**画质增强 Beta**（本地 WebGL2 超分，默认关闭；
  勾选后进入游戏画面自动开启并记住选择，仍需云端 `qualityEnhancement=1` 且显卡支持 WebGL2 才生效）。
  设置保存在本机 `localStorage`（实际存放在主程序目录 `data` 文件夹的 Chromium 配置里），只含画面/
  玩法选项，不含账号信息。旧版保存的默认「均衡」会在首次加载时自动迁移为「超清」一次并被记住。
4. 点 **「开始游戏」**：启动器只负责启动流程：云登录 → 查时长 → 设置区服策略 → 测速 → 获取区服 →
   `CommonStartGame` →（如需）排队 → 解析 GS 地址。启动器内显示进度，启动/排队阶段可点
   「取消启动」。云端下发成功后，主进程**自动展开独立的游戏窗口**；游戏窗口显示后启动器自动
   隐藏（不再显示运行日志卡片，也没有启动器全屏按钮）。启动器不承载 WebRTC/画面。
   需要再次操作启动器时，关闭/退出游戏窗口，或待其异常退出后，启动器会自动重新显示并聚焦。
   游戏窗口运行期间可随时通过其工具栏「停止并关闭」或窗口关闭按钮结束游戏。
5. **独立游戏窗口**：视频区域按启动器所选目标分辨率换算为 Electron DIP 尺寸（例如
   2560×1440 在 200% 缩放的显示器上视频区域为 1280×720 DIP），最下方固定 48px 工具栏加在
   视频区域之外，不参与分辨率计算；扣除窗框和工具栏后按所在显示器的可用工作区等比缩放
   （分辨率大于屏幕时保持宽高比缩小并居中，不会超出任务栏/屏幕），随后在该窗口内建立原生
   WebRTC 连接并播放游戏画面与声音（`<video>` 默认静音以避开自动播放拦截，声音由独立
   `<audio>` 播放）。传递到游戏内的 SDPInfo、预登录分辨率、`SetGameResolution`、首帧设置与
   鼠标坐标映射均使用启动器设置的 `width/height/fps/bitrateGear/dpi`，不再按 `<video>` 实际
   显示尺寸或浏览器 DPR 改写。
   - **画面开始播放后即可操作**：键盘、鼠标移动/点击/滚轮会通过官方 `CtrlMsg` 协议发往云端；
     未锁定或云端显示光标时，鼠标位置按 `<video>` 实际画面区域（`object-fit: contain` 去掉
     黑边后）换算到启动器所选游戏分辨率。游戏窗口失焦时不发送鼠标移动/滚轮，避免鼠标经过
     非焦点窗口时误转视角。未锁定状态下左键点击画面内容区域会先发送这次点击，再自动重新锁定鼠标。
   - **游戏内实时画质与帧率切换（底部工具栏按钮）**：固定 48px 底部工具栏内显示
     「画质：超清 ▾」与「帧率：60帧 ▾」按钮；点击展开向上弹出的选择面板。
     - 画质：`超清`（官方 SD，档位 1，10000/5000 kbps，约 40MB/分钟）与 `均衡`
       （官方 HD，档位 2，8000/2000 kbps，约 24MB/分钟）；按官方 `setBitrateRange` 流程在
       当前 DataChannel 先发 `ResetVideoBitrate(新上限)`、再发 `autoBitrateAdjust(新下限)`，
       无需重连；点击当前档位也会按官方行为重新下发。
     - 帧率：`30帧` 与 `60帧`；按官方 `setFps` 在当前 DataChannel 发送 `SetFps`
       （String arg），无需重连。
     - **画质增强 Beta**（0.3.15）：画质面板下方新增「画质增强 Beta：开启/关闭」按钮（仅切换本地渲染，
       不向云端发送协议包）。仅当 `sdkData.qualityEnhancement === 1` 且环境支持 WebGL2 时显示；流播放、
       DataChannel 打开且首帧设置发送后可用。开启后在原 `<video>` 上叠加 WebGL2 canvas 做本地 5-tap
       高斯反锐化（不改云端码率/帧率）；失败或 WebGL2 上下文丢失会自动关闭、回退原画并同步取消
       启动器勾选；下次画面播放时按保存的勾选偏好自动开启。
     - 切换后启动器对应下拉框与保存的设置同步更新。流播放、DataChannel 打开且首帧设置发送后
       才显示；鼠标居中锁定期间按钮变淡、选项禁用并自动收起面板，先按一次 **Win+Shift**
       释放鼠标并在画面内显示光标，再点击选择。
   - **鼠标锁定（Raw Input 相对位移 + 视频内容区持续居中限位）**：游戏启动后默认锁定鼠标并隐藏
     系统光标；随包的主进程辅助程序登记 Raw Input，持续读取相对移动 `dx/dy`（不依赖系统光标
     是否到达边缘），同时把系统光标限制在**视频实际内容矩形**内（不含底部 48px 工具栏
     与黑边），并在相对模式下每个 8ms tick 持续把它重新居中到内容区中心，因此锁定期间光标不会
     漂到画面边缘，Win+Shift 释放瞬间它出现在游戏画面中心。锁定状态且云端光标不是 `show` 时，
     游戏窗口进入相对模式：不再用 DOM 鼠标坐标，而是把辅助程序发来的批量相对位移拆成 ±127 的
     官方事件步长并持续累加，因此左右上下移动都能持续旋转视角，不会在画面边缘被“限定死”。
     未锁定时左键点击 `<video>` 实际画面区域会计入一次普通点击并自动重新锁定（点击工具栏/面板
     不触发）。需要把鼠标移出游戏画面时按一次 **Win+Shift**（Win 键 + Shift，两个键按下的瞬间
     触发，无需长按）：先居中再解除系统光标限位，并在视频实际画面内显示系统光标（即使云端
     `OnCursorData` 仍为 `hide`，不必先把鼠标移到画面外才看见）；再按一次 **Win+Shift** 立即
     重新锁定（重新居中、恢复限制、隐藏光标），不请求浏览器 Pointer Lock。`Ctrl` 与 `Alt`
     都不参与锁定组合键，Ctrl 组合键与单按 Alt 均按原样发送给游戏，Esc 与 F11 也保持不变。
     窗口大小变化、视频元数据/开始播放或全屏切换时会重新同步内容矩形，云端光标模式变化也会
     同步 relative/absolute 模式。鼠标移动、Raw Input 转发、待发 rAF 移动与滚轮都要求
     `document.hasFocus()`（页面未隐藏）；游戏窗口失焦/最小化/隐藏时辅助程序自动停止捕获并释放
     限制（不挪动光标），渲染进程清空待发鼠标移动并释放已按住的键鼠状态；关闭或程序退出彻底
     释放，切换时先释放已按住的键鼠状态，避免按键卡住。
   - **Esc/Alt/F11**：**Esc** 作为游戏内菜单键、**Alt** 作为游戏内显示光标键均原样发送给游戏
     （支持左右 Alt 164/165 与 Esc 27 的官方键码）；只有游戏窗口的 **F11** 保留为本地全屏
     快捷键（启动器不支持/不响应全屏）。游戏窗口没有 Electron 菜单栏，避免 Alt/Esc 被菜单吞掉。
   - **光标显示**：云端 `OnCursorData` 为 `hide` 时隐藏系统光标并使用相对鼠标模式；`show` 时
     显示系统光标或官方下发的自定义 `.ico` 光标（含热点），鼠标改为按画面内绝对坐标映射，
     辅助程序切到 absolute 模式（仅限位，不居中、不采集 Raw Input），退出菜单回到 `hide`
     后自动切回 relative 模式。
   - **固定底部工具栏**：从左到右为「停止并关闭」、全屏 (F11)、画质/帧率按钮、极简状态与
     最右侧实时带宽。极简状态只显示区服区域（如「区服 B」「云端游戏服务器」）加上画面/数据通道
     等待或已连接、等待确认退出等连接状态；不再显示画质/帧率/超分、键鼠/光标/鼠标锁定文本，
     也移除了原 `#inputHint` 的 Win+Shift、Esc/Alt、F11 提示胶囊（键位行为不变）。实时带宽显示
     `带宽：X.XX MB/s`，每 1000ms 从 `RTCPeerConnection.getStats()` 的 `inbound-rtp` 视频流
     `bytesReceived` 实际字节增量计算，不使用画质档位估算或码率换算；暂无统计时显示 `-- MB/s`，
     重连时重置基线。没有运行日志按钮或日志抽屉；启动器面板不再显示大段用法说明文字。
   - **服务器信息**：覆盖层、进度与日志显示区服和线路类型标签（如「区服 B · 直连线路」、
     「云端游戏服务器 · 运营商匹配线路」；线路回退/异常时统一显示「首选线路」）；底栏右下角
     只显示区域标签（如「区服 B」），不显示线路类型。**任何界面与日志都不显示也不落盘游戏服务器
     IP/端口**；服务器地址仅保留在主进程/渲染进程内部的 WebRTC 信令与候选改写中，所有对外文本
     另有地址兜底脱敏。
   - **运行日志（仅文件）**：启动器与游戏窗口都不显示日志面板/按钮/抽屉；全部流程与诊断日志
     脱敏后追加写入程序目录 `data\logs\app.log`（超过 1 MiB 轮转为 `app.log.1`）。排查问题时
     请直接查看或发送该日志文件（不要发送 `session.json`、token、手机号或验证码）。
   - 画面播放后，覆盖层自动隐藏；若云端返回进度、退出、重启、`OnCursorData`、`NoInputNotify`
     等命令，会记录到文件日志和状态里（重复/未知命令去重，避免刷屏）。0.3.13 起每 20 秒另写一行
     本地 Fe 统计 `6125 - sdtg:...`（不发送到云端、不做外部统计上传），窗口关闭时强制输出一次。
     0.3.14 起收到 `ExitGame` 会显示不可被其他状态覆盖的退出确认卡片并暂停输入/释放鼠标锁定，
     点击「退出游戏」后按现有停止流程关闭窗口并回到启动器；`ClipBoardCopy` 等剪贴板请求写入
     系统剪贴板但日志只记录结果、不记录内容；`ServerMessage` 的三个字段清洗后去重记日志。
     0.3.15 起画质面板内有「画质增强 Beta」本地 WebGL2 超分开关（需云端 `qualityEnhancement=1`
     且支持 WebGL2，失败自动回退原画）。0.3.16 起未锁定点击画面内容自动重锁、失焦忽略鼠标移动/
     滚轮、滚轮监听在聚焦的 window 上并优先标准 `deltaY`、锁定期间光标持续居中且解锁时回到画面中心。
     0.3.17 起底栏右下角只保留区域名与极简连接状态，并在最右侧显示由 WebRTC 实际接收视频字节
     计算的实时带宽（移除全部操作提示文字）。
   - 等待画面超过 1.5/5/12/25 秒时会记录连接状态、候选对、视频/音频 RTP 与解码统计，并给出
     卡在 ICE、DTLS/RTP、解码还是 `<video>` 自动播放的提示；12 秒后覆盖层也会显示原因摘要。
   - 每 5 秒汇总一次最近发送的键鼠包数/字节数、云端光标/鼠标锁定状态与 Esc/Alt 透传，便于排查
     “画面有了但点击无效”的问题。
   - 关闭游戏窗口（点窗口关闭按钮、工具栏「停止并关闭」或启动器「停止游戏」）会先释放鼠标锁定
     并发送退出/结束 WebRTC；游戏窗口关闭、正常退出或渲染进程异常退出（渲染进程崩溃）后，主进程
     会通知并**自动重新显示启动器**，异常时启动器显示错误原因。
6. **出错时**：启动器顶部红色横幅显示错误信息（云接口 HTTP 状态与脱敏后的响应体片段、
   信令/ICE/数据通道错误等），详细流程只写入 `data\logs\app.log`（不打印 token、cuid、
   手机号原文；游戏窗口内不再有日志抽屉）。

### 键鼠与手柄输入

- 发送时机：`<video>` 已开始播放、本机 `welink` DataChannel 已打开且未处于重连/云端重启等待或
  `ExitGame` 退出确认状态时，键盘、鼠标与手柄事件/状态才会编码发送；退出确认期间同时释放
  已按住的键鼠状态与鼠标锁定，Win+Shift 也不会重新锁定。程序不请求也不依赖 Pointer Lock。
  焦点在输入框/按钮等界面控件上时不会误发游戏输入；游戏窗口本身未聚焦（`document.hasFocus()`
  为 false）时也不发送鼠标移动、Raw Input 位移与滚轮输入。
- 键盘：按 `event.code` 区分按键，`keyCode` 经官方规则把左右 Ctrl/Shift/Alt 规范成
  162/163、160/161、164/165；重复按键忽略；发 `keydown`/`keyup` 对应的 DOWN/UP。
  **Esc（27，游戏菜单）与单按 Alt（164/165，游戏内显示光标）不绑定任何本地动作，原样发送给游戏**；
  游戏窗口已移除 Electron 菜单；游戏窗口内仅 F11 作为本地全屏快捷键被拦截。同时按下 **Win+Shift**
  作为本地鼠标锁定切换组合键（两个键按下的瞬间触发，先释放当前按键状态，组合键松开前不再发送
  输入）；**Ctrl 与 Alt** 不参与锁定组合键，Ctrl 组合键与单按 Alt 会原样发给游戏，不与游戏内
  快捷键冲突。
- 鼠标：左/中/右/后退/前进对应 action 512/513/514/518/519；不请求 Pointer Lock。
  - **相对模式（默认锁定且云端光标不是 `show`）**：忽略 DOM 绝对坐标，使用主进程转发的 Raw Input
    相对位移。每批 `dx/dy` 由 `updateLockedMouseState` 拆分为每步不超过 ±127 的移动，逐步累计
    `mouseX/mouseY`（官方相对位移语义，不因系统光标到达限位边缘而中断），虚拟光标位置保持在
    视频内容矩形内；主进程合并后经 `requestAnimationFrame` 发送 MOUSE_MOV(516)。系统光标实际被
    `ClipCursor` 限制在视频内容区（不含 48px 工具栏/黑边），且每个 8ms tick 都被 `SetCursorPos`
    重新居中到内容区中心；显式释放（Win+Shift）时先居中再解除限位。
  - **绝对模式（未锁定或云端光标 `show`）**：按 `<video>` 实际画面区域（扣除 letterbox 黑边）
    的 DOM 坐标换算到启动器设置的游戏分辨率；锁定仍生效且云端光标 `show` 时，辅助程序只把系统
    光标限制在视频内容区内移动（absolute 模式，不居中、不采集 Raw Input）。
  - 点击：未锁定且锁定可用时，左键点击 `<video>` 实际画面区域会发送这次鼠标 DOWN 后自动
    `setMouseLockState(true)` 重新锁定；工具栏/面板/黑边区域不触发。
  - 滚轮：`normalizeWheelValue` 优先使用标准 `WheelEvent.deltaY`（负值上滚 → +120、正值下滚
    → -120），无 `deltaY` 时回退 `wheelDelta` / `detail`，统一为 ±120（MOUSE_WHEEL 515）。
    监听挂在聚焦的 `window` 上（`passive:false`）：相对锁定模式在窗口内任意位置都发送滚轮；
    非相对模式要求 `event.target === ui.gameVideo` 并按该事件更新绝对光标坐标；失焦时忽略。
    点击/滚轮在相对模式下不重算绝对坐标，避免视角跳变。
- 光标模式：处理官方 `OnCursorData` 的 `show`/`hide` 状态；`show` 时显示系统光标或官方下发的
  自定义 `.ico` 光标与热点（校验 base64，异常值忽略）并切回绝对坐标；`hide` 时仅在鼠标保持锁定
  状态隐藏系统光标并切回相对鼠标模式，按下 **Win+Shift** 释放锁定后会立即在视频画面内显示
  系统光标，直到再次锁定。
- 云端提示：`NoInputNotify` 记录一次日志并标记（`noInputNotifyRet=true`）；0.3.13 起若
  `noInputTotal <= noInputTime + 30` 且当前允许输入，则按通知的 time/total 去重自动发送
  `CtrlMsg` 保活键（`device=999`），否则只在下次用户输入时记录“已重新发送用户输入”；
  `keepLive` 不向云端回包，只在加载中/已开始后去重记录。0.3.12 起 `BitrateChange` 结构化解析
  bitrate/codecType/分辨率并去重记录（编码不一致只记录，不自动重连）；0.3.14 起 `ServerMessage`
  按官方 `[arg, arg1, arg2]` 清洗截断后去重记录（官方页面不展示该消息），`ClipBoard`、
  `OnOthers` 的 `clipboard` 子类型与裸数据 `ARM_CLIP_DATA0` 与 `ClipBoardCopy` 一样写入系统
  剪贴板但不记录内容；`OnAuthResult`/`ginput_level`（当前官方 5.15.2 SDK 未定义具体语义，底层
  `WGC_AUTH_RESULT` 在官方 `on_message` 中为空操作）与 `GameState` 等只记去重日志；
  `swap_gs_info` 解析并更新手柄协议配置（ps4/ps5/input_ver/camera）；`PipeState=1` 触发官方预登录
  回复与 `SetGameResolution`，`SendResolutionByClient` 按其分辨率回复预登录；重复 `protoVersion`
  记录一次且暂不重复发送握手数据。
- 失焦、切到后台、切换鼠标锁定、停止游戏时自动补发 UP（已按下的键/按钮），并清空待发的
  鼠标移动 rAF；失焦后鼠标移动/Raw Input/滚轮不再发送。
- **手柄（0.3.13，Gamepad API）**：游戏窗口用 `requestAnimationFrame` 轮询 + `gamepadconnected`/
  `gamepaddisconnected` 事件读取；Xbox（XInput，Y 轴反转）与 PlayStation（DS4 映射，轴中心 128）
  自动识别，按 `gsInfo.input_ver >= 2` 走 `CtrlMsgV2`（连接/状态/断开、`InputOPDataV2`）或旧
  `CtrlMsg` 增量状态机；`RequestGamePadDevice` 回复 `OnGamePadDeviceChange`；`OnOthers` 的
  `手柄震动` 转发到 `vibrationActuator`（`dual-rumble`）。重连/协议变更后重置缓存并重新发送
  连接与状态。实体手柄兼容性、震动与真实游戏内映射**仍待实机验证**。
- 触摸/移动端输入未实现。所有输入协议为官方 H5 SDK 静态还原；使用者已确认 0.3.8 的 Raw Input
  居中锁定与视角连续转动正常，0.3.11 的 Win+Shift 按下即释放并在画面内立刻显示光标、Ctrl/Alt
  原样透传、启动器删除大段说明后的界面，以及 0.3.13 的重连/重启等待/保活/手柄、0.3.16 的未聚焦
  忽略鼠标、点击画面自动锁定、光标持续居中/解锁居中与滚轮修复、0.3.17 的极简底栏状态与实时带宽
  显示**仍待真实游戏实机验证**。

## 从源码运行 / 开发

环境：Node.js >= 22（CI 使用 Node 24）；`npm install` 会安装运行依赖 `werift` 以及开发依赖
`electron@45.8.2`、`electron-builder@26.18.0`。

```bash
cd cloud-wuthering-waves-pc-client
npm install
npm start          # 启动 Electron GUI
npm test           # 离线单元测试（不访问网络）
npm run smoke      # Electron 离线界面冒烟（写 data/smoke_result.txt）
npm run dist:win   # electron-builder 打 Windows x64 zip 到 dist/
```

> 按项目约定，所有安装、编译、测试、桌面冒烟和打包都在 GitHub Actions 上执行；本机只做
> `node --check` 静态语法检查。

## 命令行（保留用于诊断）

```bash
npm run cli -- conf --json
npm run cli -- login send-code 13800138000 [--geetest-json geetest.json]
npm run cli -- login verify 13800138000 123456
npm run cli -- wallet
npm run cli -- nodes
npm run cli -- start --dry-run --width 1920 --height 1080 --fps 60 --bitrate-gear 2
npm run cli -- start --duration 60
npm run cli -- cancel
```

CLI 的 `wallet`、`nodes`、`start --dry-run` 只做接口/参数检查；`start` 使用 Node `werift` +
本地 `ffplay`/`ffmpeg` 播放，且没有键鼠/手柄输入，仅适合定位登录、下发、信令、流媒体问题。
CLI 的诊断解析器（`src/protocol.mjs`）仍保留较旧的命令集合与流程，**不包含** 0.3.13 的重连、
`GameRestart` 等待、`NoInputNotify` 保活、手柄、Fe `6125` 本地日志以及 0.3.14 的 `ClipBoardCopy`
剪贴板写入、`ExitGame` 退出确认、`ServerMessage` 结构化日志、0.3.15 的画质增强 Beta 本地 WebGL2
超分、0.3.16 的鼠标焦点门禁/点击自动锁定/持续居中/滚轮修复，以及 0.3.17 的极简底栏状态与
WebRTC `inbound-rtp` 视频实际接收带宽显示等 GUI 新功能；这些行为只在
桌面 GUI 渲染进程与浏览器安全模块中实现。CLI 的
默认会话文件是它所在程序目录下的 `data\session.json`（与同一目录的 GUI 共用）；独立解包的 CLI
zip 使用自己的 `data` 文件夹，可在 GUI 里导入它的 `session.json`。Windows CLI 免安装包
（`cloud-wuthering-waves-pc-client-cli-<version>-win-x64.zip`）自带 `node.exe`、`werift` 依赖和
`ffmpeg/ffplay`，仍是旧的命令窗交互模式。

### CLI start 选项（摘要）

`--width` `--height`（默认 1920×1080）、`--fps`（60）、`--dpi`（96）、
`--bitrate-gear 1|2`（默认 1；1=超清 10000/5000，2=均衡 8000/2000）、`--bitrate`、`--codec 18`（仅 H264）、`--pay-type`
（auto/free/pay/card/experience）、`--region-model 0|1|2`（1）、`--no-set-region-model`、
`--ping-results FILE`、`--dry-run`、`--duration SEC`、`--no-player`、`--player CMD`、
`--record FILE`、`--ffmpeg CMD`、`--port-video` `--port-audio`、`--sdp-dir DIR`、
`--queue-poll MS`（10000）、`--handshake-timeout MS`（30000）、`--connect-timeout MS`（45000）、
`--json`、`--session FILE`、`--verbose`。

## 会话与隐私

- 桌面端中，登录 token、`cuid`、手机号只存在于 Electron **主进程**和本机会话文件
  （`<主程序目录>\data\session.json`，目录 0700、文件 0600），渲染进程拿不到完整会话。
- 本机持久化数据全部集中在主程序目录的 `data` 文件夹：`session.json`（登录会话）、
  Chromium/Electron 的 `userData` 与 `sessionData`（localStorage 设置、缓存）、`logs`
  （含 `app.log`）、`crash-dumps`。程序不再默认读写 `%USERPROFILE%\.cloud-wuwa-direct`
  或 `%APPDATA%`；也支持用环境变量 `CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR` 手动指定 `data`
  之外的位置。旧版的 `CLOUD_WUWA_DIRECT_DATA_DIR` / `CLOUD_WUWA_DIRECT_SESSION` 仍兼容读取。
- 渲染进程启用了 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、CSP
  （仅 `wuwa://app` 自身脚本/样式/媒体），只通过 `preload.cjs` 的 `window.wuwaDirect` 调用
  主进程接口；`window.open` 被拒绝，导航限制在 `wuwa://app/`。
- 启动成功后主进程把云端下发的启动数据 `sdkData`（WebRTC 建连所需，含 `packedData` 等）与
  `target/options` **只保存在主进程本次启动会话中**，且只响应独立游戏窗口角色的
  `game:get-bootstrap` 请求；启动器渲染进程拿不到 `sdkData`/`target`，启动完成结果只返回
  窗口尺寸信息。这属于本次启动的短期会话数据，不会写入 localStorage。
- 角色隔离：启动器窗口与游戏窗口共用同一页面但 URL 角色不同（`?role=launcher` / `?role=game`），
  主进程所有 IPC 都校验 `event.sender`、主 frame 与角色；启动器只能调用登录/导入/时长/设置/
  启动/取消/停止请求，`game:get-bootstrap`、`game:get-login-bridge`、`game:report-status`、
  `game:report-quality`、`game:report-fps`、`game:report-super-resolution`、`game:notify-closed`、
  `game:write-clipboard` 等只接受游戏窗口。游戏窗口创建后移除菜单
  （`removeMenu`/`setMenu(null)`），避免 Alt/Esc 被 Electron 菜单消费。主进程全局也移除了应用菜单。
  `game:write-clipboard` 只写入纯文本、拒绝空值/超过 1 MiB 的内容，主进程与渲染进程都不把剪贴板
  文本写入日志；游戏发给云端的剪贴板/退出/服务器消息日志只包含来源、字段长度或清洗后的
  `ServerMessage` 三字段，不记录 `CopyText` 原文。画质增强 Beta 的检测日志只写
  `qualityEnhancement` 是否允许与 WebGL2/本地超分是否可用的布尔状态，不记录 `sdkData` 原文。
- 界面会话摘要只含 `updatedAt`、脱敏用户名、脱敏手机号；日志不打印 token、`cuid`、明文手机号。
  `data\logs\app.log` 在写入前会脱敏 JWT、`Authorization`/Cookie、token/cuid/phone/密码等字段
  值及疑似手机号；SDP/统计摘要不包含候选地址、ICE 用户名/密码或 DTLS 指纹。**游戏服务器 IP/端口
  不出现在界面、进度、覆盖层或日志中**，只显示区服/线路类型标签；对外文本与落盘日志另有
  IPv4/`[IPv6]` 地址兜底脱敏，服务器地址只用于内部 WebRTC/WS 信令和 answer 候选改写。主进程只接受来自
  已知启动器/游戏窗口 `wuwa://app/` 页面（角色匹配）的 `app:log` 消息，并限制单行长度、按
  1 MiB 轮转。
- 游戏登录桥接：主进程只在“来自独立游戏窗口、且本次启动已成功（`gameLaunchGranted` 且有
  `activeGameSession`）”时通过 `game:get-login-bridge` 返回 `OnCloudGameLogin` 所需的
  `{cuid, token, username, TraceId}`，游戏渲染进程把它按官方 `DataToGameWithKey` 发到云端游戏
  通道（这是官方协议本身），但绝不写入日志或 localStorage。`data\game_bridge.json` 只保存用于
  `TraceId` 的随机 UUIDv7，不含任何账号凭据；退出登录/导入新会话时会清除“已启动”授权，
  需要重新点「开始游戏」。
- 登录页的 logo 来自随程序打包的本地 `gui/assets/logo-pc.svg`（官方 H5 公开素材，不含脚本或
  远程引用）；登录卡片不加载任何远端网页、样式或脚本。
- 登录信息与会话只保存在本机，不会上传到任何其它地方；请不要把自己的会话文件分享给他人。
  `app.log` 用于排查连接问题，可先自行检查后再分享；**绝不要分享 `session.json`、短信验证码、
  登录 token 或密码**。

## 修复与版本记录

- **0.3.19**：项目改名：
  - GitHub 仓库、包名、产物与 `appId` 改为 `cloud-wuthering-waves-pc-client`；产品名、主程序与 CLI 启动器改为
    `CloudWutheringWavesPCClient`（启动器界面与窗口标题为 `Cloud Wuthering Waves PC Client`），原生鼠标辅助程序改为
    `CloudWutheringWavesMouseLock`；CLI 与环境变量同步新名称（`CLOUD_WUTHERING_WAVES_PC_CLIENT_DATA_DIR` /
    `CLOUD_WUTHERING_WAVES_PC_CLIENT_SESSION`，旧 `CLOUD_WUWA_DIRECT_*` 仍兼容）；渲染进程旧的
    `cloudWuwaDirect.gui.settings.v1` localStorage 设置会回退读取并改用新 key `cloudWutheringWavesPCClient.gui.settings.v1`。
  - 版本号递增到 0.3.19；应用逻辑与功能与 0.3.18 相同。
  - **测试**：更新 `gui-package` / `storage` / `playback` / `h5login` 的包名、可执行文件名、标题与环境变量断言；未改运行逻辑。
  - **未验证**：沿用 0.3.17/0.3.18 的全部未实机验证项；构建与 Electron 冒烟只由 GitHub Actions 验证。

- **0.3.18**：仓库结构调整：
  - 将原 `experiment/direct-stream/` 的直连桌面端移至仓库根目录，并作为 `master` 主分支内容发布；
    删除旧的 Electron 官方网页外壳项目（`electron/`、旧根配置/锁文件、`tools/`、旧的
    `.github/workflows/build.yml`）及旧 `ci-latest` 发布。
  - 工作流 `direct-stream.yml` / `direct-stream-build.yml` 的触发分支改为 `master`，路径过滤、工作目录、
    产物上传与发布路径改为仓库根目录；应用版本号更新为 0.3.18（`package.json`、`src/constants.mjs`），
    应用功能与 0.3.17 相同。
  - **测试**：更新 `test/storage.test.mjs` 与 `test/gui-package.test.mjs` 的仓库根路径断言；未改应用逻辑。
  - **未验证**：本版仅做仓库结构迁移，沿用 0.3.17 及之前的全部未实机验证项；迁移后的构建/冒烟由
    GitHub Actions 验证，不代表真实账号或外设行为已验证。
- **0.3.17**：精简右下角状态并新增实时带宽显示：
  - **底栏状态瘦身**：`refreshStageStatus` 不再输出线路类型、画质/帧率/超分、键鼠/光标/鼠标锁定
    等文本，只保留 `serverRegionLabel`（区服区域或「云端游戏服务器」）与画面/数据通道等待或
    已连接、等待确认退出等极简状态；移除 `#inputHint` 元素、`.input-hint` 样式及 renderer 中
    的提示文案逻辑（Win+Shift、Esc/Alt、F11 键位行为与 Esc/Alt 透传保持不变）。
  - **区服区域标签**：`src/server-label.mjs` 新增 `formatServerRegion`（清洗控制字符、截断 48 字符，
    空值回退「云端游戏服务器」）；主进程 `game:get-bootstrap` 新增返回 `serverRegion`
    （`activeGameSession.summary.primaryRegion`），渲染进程据此生成 `serverRegionLabel` 供底栏
    显示。覆盖层、进度与日志继续使用包含线路类型的 `serverLabel`。
  - **实时带宽**：新增 `src/network-speed.mjs`：`extractInboundVideoBytes` 汇总
    `RTCStatsReport` 中 `inbound-rtp` 且 `kind/mediaType=video` 的 `bytesReceived`；
    `sampleNetworkSpeed` 按秒差分计算字节/秒并在计数器回退/时钟异常时重建基线；
    `formatNetworkSpeed` 以 MiB/s 保留两位小数，无数据显示 `-- MB/s`。渲染进程
    `startNetworkSpeedMonitor` 在每次 `establishConnection` 后以 `NETWORK_SPEED_POLL_INTERVAL_MS`
    （1000ms）调用 `pc.getStats()`，经 `rt.connId`/`rt.pc`/meter 守卫忽略重连后的旧结果；
    `teardownConnection` 与 `cleanupStageUi` 停止计时器并重置/隐藏显示。底栏最右侧
    `#stageNetSpeed` 显示 `带宽：X.XX MB/s`，数值只来自真实接收字节，不按画质档位估算，也不从
    配置码率换算。
  - **测试与文档**：新增 `test/network-speed.test.mjs`（视频流汇总与过滤、差速计算、占位格式、
    计数器/时钟回退）；`test/server-label.test.mjs` 增补 `formatServerRegion`；`test/gui-package.test.mjs`
    更新底栏与状态断言（确认无旧提示/画质/鼠标/线路文本，确认带宽元素、样式、采样与生命周期
    接线）并移除 `#inputHint` 断言；版本与发布说明更新到 0.3.17。
  - **未验证**：上述行为仅经离线单元测试、静态断言与 Electron 离线冒烟；真实账号下底栏实时带宽
    数值与官方页面对照、切换画质/断线重连后的刷新与重置表现，以及真实桌面上的底栏排版**尚未实机确认**。
- **0.3.16**：根据实机反馈修复鼠标锁定、点击自动锁定、光标居中与滚轮输入：
  - **非焦点不发送视角移动**：`gui/renderer.mjs` 新增 `isGameWindowFocused()`（`document.hasFocus()`
    且页面未隐藏），在 DOM `mousemove`、主进程转发的 Raw Input `mouse-delta`、待发鼠标移动 rAF 回调与
    滚轮处理中统一门禁；新增 `clearPendingMouse(rt)` 清空 `pendingMouse` 并取消 `mouseRaf`，用于
    `visibilitychange` 隐藏、`window.blur`、`releaseAllInputs` 与云端光标模式切换。
  - **点击游戏画面自动锁定**：新增 `isPointInGameVideoContent(event)` 判断点击是否落在
    `getGameVideoContentRect()` 实际画面内；`onMouseDown` 在未锁定、锁定可用、左键、目标为 `<video>`
    且点在内容区时，先发送本次 DOWN，再 `setMouseLockState(true, { reason: "点击游戏画面自动锁定" })`。
    工具栏/画质/帧率面板/黑边不会触发；Win+Shift 切换仍可用；提示与日志同步说明可直接点击画面。
  - **光标持续居中与解锁位置**：`native/MouseLock.cs` 相对模式每个 8ms tick 都调用 `CenterCursor(rect)`
    把系统光标钉在内容区中心，不再随物理鼠标漂到限位边缘；显式 `release` 时（`!want && appliedRelative`）
    先在 `lastRect` 中心居中再 `ClipCursor(IntPtr.Zero)`，自动释放（失焦等，`want` 仍为 true）不挪动光标。
    新增 `lock <hwnd> <left> <top> <right> <bottom> <relative|absolute>` 第七段模式：`absolute`
    仅限位、不居中、不采集 Raw Input；主进程 `mouseLockMode` 贯穿 set/update IPC，渲染进程新增
    `currentMouseLockMode(rt)` 与带模式的 `mouseLockRectKey`/`syncMouseLockRect`，并在
    `handleCursorCommand` 的 `show`/`hide` 切换时清待发鼠标并同步模式。
  - **滚轮输入**：`normalizeWheelValue` 改为优先标准 `deltaY`（负值 → +120、正值 → -120），无 `deltaY`
    时回退 `wheelDelta`/`detail`；`wheel` 监听从 `ui.gameVideo` 改为聚焦的 `window`（`passive:false`），
    相对锁定模式不再依赖事件目标；非相对模式仍要求 `event.target === ui.gameVideo` 并更新绝对坐标；
    所有模式都要求焦点并 `preventDefault`。
  - **测试与文档**：`test/browser-input.test.mjs` 更新滚轮归一化用例（`deltaY` 优先与冲突回退）；
    `test/gui-package.test.mjs` 增补相对/绝对模式辅助程序、释放居中、焦点门禁、点击自动锁定、window
    滚轮监听与 `clearPendingMouse` 静态断言；版本与发布说明更新到 0.3.16。
  - **未验证**：上述行为仅经离线单元测试、静态断言与 Electron 离线冒烟（辅助程序 `--self-test`）
    验证，真实 Windows 桌面的焦点切换、点击自动锁定、连续居中/解锁位置与滚轮翻页效果**尚未实机确认**。
- **0.3.15**：加入官方「画质增强 Beta」入口与本地 WebGL2 超分实现：
  - **支持判定与实现范围**：新增 `src/super-resolution.mjs`：`getSuperResolutionSupport(sdkData, {webgl2})`
    仅在 `sdkData.qualityEnhancement === 1`（严格数值）且 WebGL2 可用时返回可用；`FrameEnhancer` 使用 5-tap
    高斯核（sigma 1.2）、sharpen 0.75、stride 1、阈值 2/255，通过叠加 `<canvas id="gameCanvas">` 与
    `requestVideoFrameCallback`（回退 rAF）上传当前 `<video>` 帧并绘制亮度门控反锐化；原视频保持可见，
    首帧成功后才显示不透明 canvas 覆盖原视频，上下文丢失/初始化或绘制失败立即隐藏 canvas 回退原画。
    **官方 `srsrender-config` 远程配置在核对时
    返回 404，未复刻官方加密 shader、解密流程与 colorEnhance 3/4 级配置**。
  - **界面、同步与持久化**：启动器新增 `#optSuperResolution` 复选框并写入 `localStorage` 设置
    `superResolution` 与启动 options（主进程 `normalizeGameOptions` 严格布尔归一化）；游戏窗口画质面板
    内新增 `#stageSuperResSection`/`#btnSuperRes`，仅支持时显示，鼠标锁定期间禁用；`playing` 时按保存
    偏好自动开启一次；手动切换经 `game:report-super-resolution`（仅游戏窗口、校验布尔 payload）→
    `window:event {type:"game-super-resolution"}` 同步启动器复选框/设置；运行时失败会关闭并报告 false、
    清除保存偏好并记录回退原画；`teardownConnection` 停止渲染并重置运行状态，重连画面恢复后按偏好重新开启。
  - **测试与文档**：新增 `test/super-resolution.test.mjs`（官方支持门禁、严格布尔、高斯核、shader 自包含、
    假 WebGL2 的启动/绘制/停止/上下文丢失/失败回退），`gui-package` 增加对应 UI/IPC/生命周期静态断言；
    版本与发布说明更新到 0.3.15。
  - **未验证**：云端真实账号是否下发 `qualityEnhancement=1`、本地超分在真实游戏画面与真实显卡驱动上的
    观感/性能、Win+Shift 释放后的面板交互与重连后自动恢复仅经离线单测/静态断言，**尚未实机确认**；
    CI 不测试 GPU/WebGL2 实际渲染。
- **0.3.14**：按官方 5.15.2 SDK 与当前网页前端静态核对补充宿主消息处理：
  - **剪贴板写入**：`src/browser-protocol.mjs` 新增 `parseGameMessageJson` 并解析 `ClipBoardCopy`
    的 UTF-8 JSON `{CopyText}`；新增 `ClipBoard`（`arg`）、`OnOthers` 子类型 `clipboard`
    （`arg1`）与裸数据 `ARM_CLIP_DATA0`（前缀后原文）文本来源。渲染进程 `writeGameClipboard`
    统一剥离 NUL、限制 1 MiB、忽略空内容，经 preload `writeClipboardText` 调用主进程新增
    `game:write-clipboard` IPC（仅接受游戏窗口、`isGameAppFrame` 校验）写入系统剪贴板；日志
    仅记录来源、字符数与成功/错误类型，绝不记录文本内容。主进程冒烟 API 列表增加
    `writeClipboardText`。
  - **退出确认**：`ExitGame` 解析 JSON `Content`（解析失败/空内容回退「退出游戏」）后
    `handleGameExitRequest` 点亮 `exitPromptActive`：清理重连/重启计时器、停止手柄轮询、释放
    键鼠状态与鼠标锁定、禁用输入与 Win+Shift 重锁、阻止其他覆盖层覆盖确认卡片（`showStageOverlay`
    /`hideStageOverlay` 统一守卫），点击「退出游戏」复用 `stopGame` → `closeRuntime(sendExit:true)`
    → `exitGameWindow` → 启动器恢复。
  - **服务器消息**：`ServerMessage` 解析为 `[arg, arg1, arg2]` 三个清洗截断字段，去重写入
    `云端消息 ServerMessage：f1=...`；`OnAuthResult`/`ginput_level` 保持原安全去重日志（官方 SDK
    未定义其具体语义）。
  - **测试**：扩充 `browser-protocol` 与 `gui-package` 用例/静态断言；版本与发布说明更新到
    0.3.14。
  - **未验证**：剪贴板写入、`ExitGame` 真实触发与退出返回、`ServerMessage` 及相关服务端文本
    下发仅在离线单测与静态断言中覆盖，真实游戏内行为仍需实机确认。
- **0.3.13**：基于官方 H5 SDK / 云游戏前端静态分析补齐连接恢复、云端重启、保活、手柄与本地 Fe
  日志，并完成一次全项目自审：
  - **断线重连（`src/reconnect-policy.mjs` + 渲染进程）**：新增官方策略常量——最多 10 次尝试、
    每次 5 秒超时、退避 `1000 * min(times + 1, 5)`（1/2/3/4/5/5… 秒）、60 秒总窗口；
    `sanitizeGsIpList`/`pickNextLine` 清洗并对单线模型多条 `gsIpList` 轮换下一条线路（不记录
    原始 IP）。`teardownConnection` 拆除旧传输但不发送 `EXIT_BYTES`，保留待发送应用数据、Fe
    计数、重连状态；`handleRuntimeLost` 在重连中再次失联时计一次失败，重连失败/窗口到期显示
    可重试/取消的覆盖层，初始连接在进入游戏前失败仍直接返回启动器。重连后 `protoVersion` 在
    `gameStarted && gsmToken` 时改发 `buildAuthV2CmdBytes` + `buildAuthCmdBytes`（`authV2` 的
    `arg` 为 JSON 字符串、`auth` 含 `arg`/`arg1`/原始 `data`，不记录令牌）代替 `PackedData`；
    画面恢复后重发首帧设置、重启手柄轮询/状态同步并继续 Fe 统计。云端 `exit` 视为终止，不再
    进入重连。重连覆盖层/日志不含线路 IP 或令牌。
  - **云端 `GameRestart`（`src/browser-protocol.mjs` + 渲染进程）**：v1 `GameRestart` 仅当
    `arg` 含 `-` 时拆成 `code-message`，否则忽略（与官方 `indexOf("-") != -1` 一致）；
    `GameRestartV2` 取 `arg=code`、`arg1=message`。收到后暂停输入、记录 code/message、显示
    「云端正在重新启动」覆盖层并设 5 分钟超时；`pollRestartProgress` 仅在经过时间 > 2 秒且
    解码帧数相对基线持续增长（最近 1 秒内仍在推进，对应官方 `fpsReal > 0`）时判定成功，日志
    写独立的 `restart_success`；提供可选 `requestRestartGame` 辅助函数（未加界面按钮）。
  - **`keepLive` 与 `NoInputNotify`（渲染进程 + `src/browser-input.mjs`）**：`keepLive` 无官方
    回包，加载中/已开始后去重记录并忽略。`NoInputNotify` 在 `noInputTotal <= noInputTime + 30`
    且当前允许输入时，自动按 `device=999` 发送旧版 `CtrlMsg` 保活键（按通知 time/total 去重），
    否则按原逻辑等待下次用户输入并记录“已重新发送用户输入”。
  - **手柄（`src/gamepad.mjs` + 渲染进程 + `src/browser-input.mjs`）**：`requestAnimationFrame`
    轮询与 `gamepadconnected`/`gamepaddisconnected` 事件；按官方 ID 识别 Xbox（11，Y 轴反转）
    与 PS4/PS5（12/13，DS4 映射），实现死区、轴换算、增/减量 diff、`input_ver >= 2` 时的
    `CtrlMsgV2`/`InputOPDataV2` 连接与状态路径以及旧 `CtrlMsg` 增量状态机；首个手柄出现立即
    回 `OnGamePadDeviceChange`；解析 `swap_gs_info` 的 `ps4`/`ps5`/`input_ver`/`camera` 并在协议
    变更时重置缓存重发连接/状态；`OnOthers` 的 `手柄震动` 经 `vibrationActuator` 转发
    `dual-rumble`。重连成功后同样重置并重新同步。
  - **Fe 统计本地日志（`src/fe-stats.mjs`）**：按官方公式维护 `gameDataIndex`/`sendDataToGame...`/
    `onGameData` 等计数，每 20 秒输出一行与官方 `SEND_DATA_CONFIRM` 相同格式的
    `6125 - sdtg:...,sdtgkey:...,sdtgs:...,ogd:...,ogdkey:...,sdtgbig:...,sdtgbigs:...`；无变化
    不重复，仅在本地 `app.log` 记录，**无任何云端消息或外部统计上传**，窗口关闭时强制落盘。
  - **测试与文档**：新增 `test/reconnect-policy.test.mjs`、`test/gamepad.test.mjs`、
    `test/fe-stats.test.mjs`；扩充 `browser-protocol`/`browser-input`/`game-flow` 用例与
    `gui-package` 静态断言；版本号与发布说明更新到 0.3.13。
  - **未验证**：CI 只覆盖离线单测、静态断言、离线冒烟与打包。真实网络断线后的自动重连、
    `authV2` + `auth` 是否被云端接受并恢复画面、真实 `GameRestart` 触发与成功判定、
    `NoInputNotify` 自动保活是否被云端认可、实体 Xbox/PS 手柄映射与震动、Fe `6125` 日志在真实
    对局中的数值仍需实机确认。
- **0.3.12**：根据实机反馈（画质切换与启动器画质选择不生效；按钮要求统一放到底栏；官方还有
  30/60 帧率）重新核对官方前端与 SDK：
  - **协议时序与诊断修复**：核对官方 `WelinkCloudGame.min.js`/`modal`：启动参数
    `{tenantKey, gameId, resolution, bitRate, fps, codecType, version:"v1.0"}` 与
    `SetFps`/`ResetVideoBitrate`/`autoBitrateAdjust` 本已一致。渲染进程新增
    `hasFirstFrameHandshake`/`maybeSendFirstFrameSetup`：仅在画面播放、DataChannel 打开且
    `LocalIm → ChannelType → PackedData` 握手结束后发首帧设置（2.5 秒兜底、失败 1.5 秒重试，
    不再因为 `playing` 早于握手而永久标记已发送）；`loadeddata`/`canplay`/`playing`/`dc-open`/
    `packed-data` 均可触发。新增 `startSdkHeartbeatLoop` 按官方 `gsProxyHeartBeat` 每 1 秒发送
    `SDKHeartBeat`（`buildSdkHeartbeatCmdBytes`），`closeRuntime` 清理全部新定时器。
    `interpretServerCommand` 将 `BitrateChange` 解析为 `bitrate_change`（bitrate/codecType/
    分辨率），渲染进程去重记录并在 codecType 与请求不一致时提示（不自动重连）。主进程日志
    增加不含凭据的云端启动参数摘要。
  - **底栏画质/帧率控件**：`#stageQuality` 从 `#videoStage` 移入 `.stage-toolbar`，新增
    `#stageFps`（`btnFpsToggle`/`stageFpsPanel`/`btnFps30`/`btnFps60`）。CSS 工具栏改为
    `position:relative; z-index:20; overflow:visible`，面板 `position:absolute; left:0;
    bottom:calc(100% + 8px); z-index:40` 向上弹出；`.stage-toolbar` 仍固定 48px，不参与窗口
    尺寸/锁定矩形。`applyQualityGear` 同档位也重新发送 `ResetVideoBitrate → autoBitrateAdjust`。
    新增 `applyFps`/`selectFps`/`toggleFpsPanel`/`updateFpsUi`/`closeFpsPanel`，按官方发送
    `SetFps`（String arg 30/60）；`quality.mjs` 新增 `FPS_OPTIONS=[30,60]`、
    `isKnownFps`/`normalizeFps`/`getFpsInfo`；启动器 `#optFps` 改为 30帧/60帧并保留启动器
    画质/帧率默认与设置迁移。主进程新增 `game:report-fps`（仅游戏窗口）更新
    `activeGameSession.options.fps` 并转发 `window:event {type:"game-fps"}`，预加载暴露
    `reportGameFps`，启动器 `applyLauncherGameFps` 同步 `#optFps` 并保存。
  - **官方标签核实**：当前官方前端画质面板可见标签是「超清」(SD/1, 10000/5000) 与
    「均衡」(HD/2, 8000/2000)，帧率是 30帧/60帧；未找到「标准/高清」画质标签。官方 store
    默认 `bitRate=2`，本实验按 0.3.10 用户要求仍默认 1（超清）。启动器/面板文案同步注明
    官方 SD/HD 档位。
  - **测试与文档**：`quality.test.mjs` 增加 30/60 帧率用例；`browser-protocol.test.mjs` 增加
    `SDKHeartBeat` 编码与 `BitrateChange` 结构化解析用例；`gui-package.test.mjs` 改查底栏
    放置、向上面板 CSS、握手等待/重试/SDK 心跳/清理、FPS 实时切换/同步、`BitrateChange`
    日志和 `game:report-fps` 门禁；README 与工作流发布说明更新到 0.3.12。
  - **未验证**：CI 通过单元测试/离线冒烟/打包，真实账号下的首帧是否完成握手、`SDKHeartBeat`
    与 `BitrateChange` 实际反馈、云端是否即时采纳画质/帧率切换及按钮点击仍待实机确认。
- **0.3.11**：根据要求将鼠标锁定解锁/重新锁定快捷键从 `Win+Shift+Alt` 改为 `Win+Shift`
  （不再需要 Alt）：
  - `src/browser-input.mjs` 的 `normalizeChordModifierKey` 不再跟踪 Alt（只识别 Shift 左右与
    Meta/OS/Win 左右），`isMouseLockChordHeld` 只要求 Meta+Shift 同时按住；Ctrl 与单按 Alt
    都不参与组合键，按原样经 `CtrlMsg` 发送给游戏，Esc 与 F11 行为不变。
  - 渲染进程日志、底部工具栏提示、全屏/鼠标锁定说明及右上角画质按钮/面板提示统一改为
    「Win+Shift 释放/重新锁定」；原生辅助程序注释同步；锁定释放瞬间显示系统光标、再按重新锁定、
    画质实时切换等其他行为不变。
  - 单元测试：`browser-input` 更新为 Win+Shift 组合键用例，断言 Alt 左右/单按 Alt 不进入
    锁定组合键、Meta+Shift 触发、仅单键或 Ctrl+Shift 等不触发；`gui-package` 更新提示文字与
    组合键静态断言。真实桌面下 Win+Shift 的组合键拦截、释放后画面内光标与再锁定**仍待实机验证**。
- **0.3.10**：根据反馈（进入游戏默认偏糊，官方网页画面右上角有浮动画质按钮可切高清）：
  - **官方画质档位与切换流程**：静态核对官方 `modal-0a071ac8.js` / `WelinkCloudGame.min.js`
    (5.15.2)：`超清`=档位 1（`SD`，10000/5000 kbps，约 40MB/分钟）、`均衡`=档位 2（`HD`，
    8000/2000 kbps，约 24MB/分钟）；游戏内面板调用 `setBitrateRange(lower, upper)` 时 SDK 在
    已打开的 DataChannel 依次发送 `ResetVideoBitrate(upper)` → `autoBitrateAdjust(lower)`，
    不重连、不重建 PeerConnection，也不重发 FPS/分辨率。`画质增强 Beta` 是另一项云端/客户端
    超分能力，0.3.10 时未实现（0.3.15 已加入本地 WebGL2 版，见上文）。
  - **默认超清 + 旧设置迁移**：`src/constants.mjs` 为 `WELINK.launch.bitRateGears` 补充官方
    标签/预计流量并把 `defaultBitRateGear` 改为 1；新增 `src/quality.mjs` 提供档位校验/信息、
    `buildQualitySwitchPackets` 与 `migrateLegacyBitrateGear`。启动器 `#optBitrateGear` 改为
    「超清 · 高清档（约 40MB/分钟）」/「均衡（约 24MB/分钟）」并默认选中超清；CLI
    `--bitrate-gear` 默认 1。`loadSettings` 将旧 localStorage 中无版本标记的 `bitrateGear: 2`
    自动迁移为 1 并写入 `settingsSchemaVersion: 2`，迁移后手动选择的均衡不会被再次覆盖。
  - **右上角浮动画质按钮**：`gui/index.html`/`style.css` 在 `#videoStage` 内新增 `#stageQuality`
    浮动按钮（「画质：超清 ▾」）与 `#stageQualityPanel` 画质选择面板（超清/均衡），不进入
    固定 48px 工具栏、不影响窗口尺寸/锁定矩形计算。渲染进程 `updateQualityUi` 仅在画面播放、
    `rt.dc` 打开、`rt.dcOpen` 且 `rt.firstFrameSettingsSent` 后显示；`isRelativeMouseMode(rt)`
    时按钮变淡、选项禁用并收起面板，释放鼠标（0.3.11 起为 Win+Shift）后按钮可用。
  - **实时切换与启动器同步**：`applyQualityGear` 校验未关闭、已知档位、DataChannel open、
    画面播放且首帧设置已发，用 `buildQualitySwitchPackets` 在当前 DataChannel 依次发送
    `ResetVideoBitrate` → `autoBitrateAdjust`（与官方 `setBitrateRange` 一致），更新
    `rt.options.bitrateGear`/`state.currentOptions.bitrateGear` 后 `updateQualityUi`、
    `refreshStageStatus`（状态含「画质 超清/均衡」），并通过预加载 `reportGameQuality` →
    IPC `game:report-quality`（只接受游戏窗口）更新 `activeGameSession.options`，主进程转发
    `window:event {type:"game-quality"}` 给启动器；启动器 `applyLauncherGameQuality` 同步
    下拉框并 `saveSettings()`。
  - 测试：新增 `test/quality.test.mjs`（官方档位默认/标签、实时切换包顺序与载荷、旧设置迁移），
    `test/protocol.test.mjs` 更新默认 `bitRate` 为 10000 并覆盖档位 2；`test/gui-package.test.mjs`
    增补 HTML/CSS/渲染进程/主进程/预加载的档位默认、浮动画质 UI、锁定禁用、实时切换不带重连、
    IPC 角色门禁与同步断言。
  - 真实账号下默认超清画质观感、云端对实时切换命令的响应、浮动画质按钮在锁定/释放/全屏下的
    交互与启动器同步**仍未实机验证**。
- **0.3.9**：根据实机反馈（“现在能锁定在中间了，转动游戏画面也正常了”，但原解锁组合键 Ctrl+Alt
  中的 Ctrl 与游戏内快捷键冲突，且解锁需要长按、鼠标在画面内不可见、移动到画面外才显示；并要求
  删除启动器大段说明文字）：
  - **解锁组合键改为 Win+Shift+Alt**：`src/browser-input.mjs` 新增
    `normalizeChordModifierKey(event)`（识别 Shift/Alt/Meta 左右键，忽略 Control）与
    `isMouseLockChordHeld(heldKeys)`（要求 Meta+Shift+Alt 同时按住）；渲染进程
    `modifierKeyId`/`chordModifiersHeld` 改用这两个函数。`Ctrl` 不再进入组合键跟踪，Ctrl 组合键
    会走正常 `CtrlMsg` 原样发给游戏，避免与游戏内 Ctrl 快捷键冲突。
  - **按下即释放并显示光标**：组合键在第三个键 `keydown` 时立即切换，不需要长按；释放时先
    `releaseAllInputs` 再调用 `setMouseLockState(false)`，立即通知主进程释放原生锁定与限位。
    `applyGameCursorStyle` 现在根据 `state.mouseLocked` 决定：锁定且云端光标 `hide` 时隐藏系统
    光标；未锁定时即使云端光标仍是 `hide` 也在视频画面内立即显示 `default` 系统光标（`show`
    自定义光标逻辑保留）。`setMouseLockState` 在状态变化时立即重新应用光标样式，因此按一次
    Win+Shift+Alt 后无需把鼠标移出画面即可看到光标；再按一次重新锁定并隐藏。
  - **移除启动器大段说明**：删除 `gui/index.html` 启动器设置卡片底部从“启动器只负责登录与启动”
    到“运行日志只写入程序目录 data\logs\app.log”的整段 `<p class="hint">`；底部工具栏提示更新为
    `Win+Shift+Alt 释放/重新锁定`，日志仍只写入 `data\logs\app.log`。
  - 单元测试：`browser-input` 新增 Win+Shift+Alt 组合键识别与 Ctrl 不触发用例；`gui-package`
    更新/新增新组合键、按下立即释放、光标显示条件、启动器说明删除与提示文字静态断言。
- **0.3.8**：根据反馈“鼠标锁定后看不到但视角无法转动、鼠标会跑到画面下方工具栏、启动器/游戏框
  运行日志不需要显示、启动器不需要 F11 全屏且启动后自动隐藏并在游戏框退出/消失后恢复显示、
  区服后面的营运商探测异常文字删掉”：
  - **原生 Raw Input 相对鼠标捕获**：重写 `native/MouseLock.cs`：创建隐藏窗口
    `CloudWuwaMouseLockRawSink` 并 `RegisterRawInputDevices`（usage page 1/usage 2、
    `RIDEV_INPUTSINK`），`WM_INPUT` 解析 `RAWMOUSE` 相对 `lLastX/lLastY` 并按 8ms `SetTimer`
    聚合为 `delta <dx> <dy>` 写到 stdout（`InvariantCulture`，限制 ±1,000,000，忽略绝对模式）；
    stdin 命令扩展为 `lock <hwnd> <left> <top> <right> <bottom>` / `release` / `quit`，其中四边为
    归一化 0..1 的视频内容矩形。锁定/画面区域变化时换算屏幕像素 `ClipCursor` 并把系统光标
    `SetCursorPos` 居中；仅当窗口可见、未最小化、前台有焦点时捕获并输出位移，失焦/最小化/隐藏/
    关闭/stdin EOF/退出自动释放，`--self-test` 保留。
  - **主进程与预加载**：主进程以 `stdio: ["pipe","pipe","ignore"]` 启动辅助程序，按行解析 stdout
    `delta` 并通过 `window:event` `{type:"mouse-delta", dx, dy}` 转发给游戏窗口；新增
    `normalizeMouseLockRect`/`formatMouseLockRect`（`lock <hwnd> l t r b` 六位小数），
    `game:set-mouse-lock` 支持 `rect`，新增仅接受游戏窗口的 `game:update-mouse-lock-rect` IPC，
    预加载暴露 `updateMouseLockRect`；辅助程序未激活/退出/收到 `mouse-lock` false 时自动释放。
  - **游戏画面内容区锁定与相对模式**：渲染进程新增 `currentMouseLockRectPayload()`：取
    `getGameVideoContentRect()`（`object-fit: contain` 去掉黑边）相对于 `window.innerWidth/Height`
    的归一化矩形并钳制 0..1，跳过极小区域；锁定、窗口尺寸变化、视频元数据/开始播放、全屏切换
    （100ms 防抖）时通过 `updateMouseLockRect` 同步，把**底部 48px 工具栏排除在锁定/限位区域外**。
    新增 `isRelativeMouseMode`（锁定且云端光标不是 `show`）：相对模式下 DOM `mousemove` 与点击/
    滚轮绝对坐标更新不再写入虚拟光标，改由 `handleRawMouseDelta` 把批量位移交给新的
    `updateLockedMouseState`；该函数把每批 `dx/dy` 拆成每步 ±127 的 `updateMouseState`（保留
    官方未钳制的 `mouseX/mouseY` 累积和按渲染矩形缩放的钳制虚拟光标），再经 RAF 合并发送
    MOUSE_MOV(516)。未锁定或云端光标 `show` 时维持绝对坐标映射。锁定时仍居中/限位在视频内容区，
    Ctrl+Alt 释放/重锁、Esc/Alt 原样透传、游戏窗口 F11 全屏保持不变。
  - **日志只落盘**：移除启动器 `.log-card`/`#logOutput`/`#btnClearLog`、覆盖层「查看运行日志」、
    工具栏「运行日志」按钮与 `#stageLogPanel` 日志抽屉及相关 CSS/状态/事件；`logLine` 仅脱敏
    追加写入 `data\logs\app.log`，界面不显示任何运行日志。
  - **启动器无全屏 + 自动隐藏/恢复**：移除启动器 `#btnFullscreen`、全屏事件绑定和状态读取；
    `window:set-fullscreen` IPC 与渲染进程 F11/全屏 UI 只接受游戏窗口。游戏窗口 `ready-to-show`
    时隐藏启动器再显示并聚焦游戏窗口；游戏窗口 `closed`（含渲染进程 `render-process-gone`
    异常退出时主动关闭）释放鼠标辅助程序、复位状态、发送 `game-closed` 并自动重新显示/聚焦
    启动器。
  - **区服标签清理**：`src/server-label.mjs` 中 `isp-no-match-first-line`、`isp-bad-code-first-line`、
    `isp-error-first-line` 回退标签统一为「首选线路」，不再带“运营商探测异常”之类后缀。
  - 更新单元测试：`browser-input` 增加 `updateLockedMouseState` 批量拆分/边缘持续累积/按渲染
    矩形缩放/空输入复用状态；`server-label` 断言干净回退标签；`gui-package` 重写日志纯文件化、
    启动器隐藏/恢复/无全屏、Raw Input 辅助程序、视频内容区锁定矩形与相对模式静态断言。全部为
    离线单测与静态检查，真实账号下的视角旋转、锁定限位、窗口隐藏/恢复**仍待实机验证**。
- **0.3.7**：根据反馈“下面的提示不要显示在游戏内、鼠标要默认锁定在游戏框内并用 Ctrl+Alt 释放、
  不要显示服务器 IP、把启动器设置的分辨率传给游戏并按它展开窗口、最下面一排工具栏不参与
  分辨率计算”：
  - **提示移到固定工具栏**：`#inputHint` 从 `#videoStage` 覆盖层移到 `.stage-toolbar` 内部，
    位于「停止并关闭 / 全屏 (F11) / 运行日志」之后、连接状态之前；视频画面上不再叠加这行提示，
    CSS 用省略号容纳长文本。工具栏固定 `flex: 0 0 48px; height: 48px`，不计入分辨率。
  - **窗口尺寸把工具栏算在视频区之外**：`computeGameWindowLayout` 新增 `toolbarHeight`
    （及 `videoWidth/videoHeight/toolbarHeight` 返回字段），视频区域按启动器目标分辨率换算
    DIP，固定 48px 工具栏加在外部，再按工作区等比缩放并把工具栏限制在可用高度内；
    `gui/main.mjs` 初始/最小高度也计入 48px。单元测试新增正常、高 DPI、超大分辨率缩放和
    极小工作区工具栏压缩用例。
  - **默认鼠标锁定 + Ctrl+Alt 切换**：新增 `native/MouseLock.cs`，CI 在 Windows 用 .NET
    `csc.exe /target:winexe` 编译到 `build/native/CloudWuwaMouseLock.exe`，通过
    `extraResources` 打包到 `resources/native/`；辅助程序从 stdin 接收 `lock <hwnd>` /
    `release` / `quit`，按当前前台游戏窗口客户区调用 Win32 `ClipCursor`，窗口不可见/最小化/
    失焦/关闭/辅助程序退出时自动释放，`--self-test` 供冒烟验证。主进程新增有版本号防竞态的
    `startMouseLockHelper` / `applyGameMouseLock` / `game:set-mouse-lock` IPC（只接受游戏窗口），
    预加载暴露 `setMouseLock`；渲染进程启动游戏时默认锁定，Ctrl+Alt 组合键先 `releaseAllInputs`
    再本地切换（不发往游戏），两键松开前抑制输入；Esc 与单按 Alt 仍原样发送，仅 F11 是本地全屏键。
    窗口关闭、退出、失焦/最小化通知都会释放。冒烟与工作流新增 `mouseLockHelper` 和 exe 打包校验。
  - **启动器分辨率贯穿游戏协议**：渲染进程 `getGameVideoResolution` 只取 `rt.options`
    的 `width/height`，`getPhysicalResolutionForGame` 直接返回它；SDPInfo、预登录
    `DeviceResolution`/`ScreenResolution`、`SetGameResolution`、首帧/补发分辨率设置与鼠标坐标
    映射全部使用启动器设置，不再读 `<video>` 实际尺寸；预登录 DPI 优先用启动器 `dpi` 选项；
    主进程 `normalizeGameOptions` 补齐/保留 `dpi`。
  - **隐藏服务器 IP/端口**：新增 `src/server-label.mjs`（区服/线路类型标签、IPv4/`[IPv6]` 兜底
    脱敏），`game-flow` 的进度与启动摘要只输出 `serverLabel`（如「区服 B · 直连线路」），
    `welink-client` 和 CLI 日志显示 GS 线路标签并脱敏地址；主进程进度/日志/状态、渲染进程
    状态/日志/覆盖层和 `log-sanitize` 落盘前都经过地址脱敏，内部信令/候选改写仍使用真实地址。
  - 新增 `test/server-label.test.mjs` 与 `window-layout` 工具栏用例，并在 `game-flow`、
    `welink-client`、`gui-package` 测试中覆盖启动器分辨率、IP 隐藏、工具栏位置、原生鼠标锁定
    辅助程序与 Ctrl+Alt 行为；真实账号下鼠标锁定/Ctrl+Alt、分辨率下发和隐藏地址效果**待实机验证**。
- **0.3.6**：根据反馈“可以进游戏了，但不要绑定 Esc/Alt，分辨率未让窗口框按游戏分辨率展开，
  登录框与游戏框分离，并模仿官方登录页显示元素”：
  - **窗口分离**：`gui/main.mjs` 拆分为启动器窗口与独立游戏窗口。启动器只负责登录/导入、
    时长、启动设置、启动进度、取消启动和游戏窗口控制（「切换到游戏窗口」「停止游戏」）；
    云端启动成功后主进程自动创建并显示独立游戏窗口，由游戏窗口加载 WebRTC/画面/键鼠输入。
    启动器不再持有 `sdkData/target`，`game:start` 仅返回不含凭据的窗口尺寸信息；`game:get-bootstrap`
    与 `game:get-login-bridge` 均按 `event.sender` + 主 frame + `wuwa://app` 角色（`role=game`）
    鉴权，并保留“本次启动成功”门禁。游戏窗口关闭/异常结束会通过 `game-closed`/`game-status`
    事件通知启动器复位状态。
  - **按所选分辨率展开窗口**：新增 `src/window-layout.mjs` 的 `computeGameWindowLayout`：把目标
    物理分辨率按显示器 `scaleFactor` 换算为 Electron DIP 内容尺寸，扣除窗框宽高后，以启动器所在
    显示器的 `workArea` 为上限等比缩放（目标大于可用区域时等比缩小并居中），`useContentSize: true`
    创建后用 `setBounds` 应用，确保窗口内容区与所选游戏分辨率一致（高 DPI 下正确折算）。
  - **移除 Pointer Lock，不绑定 Esc/Alt**：GUI 不再有 `requestPointerLock`/`exitPointerLock`、
    指针锁定监听或「锁定键鼠」按钮；游戏窗口移除 Electron 菜单（`removeMenu`/`setMenu(null)`），
    全局应用菜单设为空。键盘仅 F11 作为本地全屏快捷键，Esc（27）与 Alt（左侧 164/右侧 165）
    按普通游戏按键通过 `CtrlMsg` 原样发送；鼠标输入始终按 `<video>` 实际内容区域坐标映射，
    `OnCursorData` 只控制系统/自定义光标显示或隐藏。
  - **官方风格紧凑登录卡片**：登录页改为白底 `376px` 圆角卡片，使用随程序打包的官方
    `gui/assets/logo-pc.svg` 本地 logo、`+86` 手机号输入、验证码输入与「获取验证码」、协议勾选、
    深色登录按钮、小型蓝色导入按钮及可折叠的 GeeTest/导入区；不加载任何远程脚本/样式，CSP 不变。
    登录前必须勾选同意协议。
  - 新增 `test/window-layout.test.mjs`（正常分辨率精确内容区、高 DPI 换算、超大分辨率等比缩小、
    窗框扣除）并重写 `test/gui-package.test.mjs` 相应断言（角色鉴权、窗口尺寸、无 Pointer Lock、
    Esc/Alt 直通、官方登录卡片、本地 logo、冒烟新增 `launcherRole`/`bootstrapGated` 检查项）。
  - 双窗口分离、分辨率窗口尺寸、Esc/Alt 透传和新版登录界面的真实账号效果**仍待实机验证**；
    0.3.5 官方宿主消息层保留未改。若出现问题，请把 `data\logs\app.log` 脱敏后发给开发者。
- **0.3.5**：针对“不行，是能进去能看到登录的背景，但是无法显示游戏内容”的反馈：
  - 对照官方云·鸣潮页面的宿主消息层补齐此前漏掉的协议回复：0.3.4 只收到并记录了云端
    `RequestLogin` 等业务消息，没有按官方流程回复 `OnCloudGameLogin`，也没有处理宿主带 key
    的数据、预登录触发与首帧画面设置，因此云端完成了建连/推流但游戏停在登录背景。
  - 渲染进程新增官方 `DataToGameWithKey` 发送队列：按官方格式 `cmd=DataToGameWithKey`、
    `arg=自增 index`、`data=载荷字节`、`arg1=key` 发送，记录待确认项；超过 800 ms 未确认时
    每 1 秒重发，收到 `BusinessDataConfirm`/`confirm_ack` 后移除，重复/未知确认只做去重日志。
  - `BusinessData` 按官方逻辑解析内层 SimpleCmd：带 `arg2`（`wl*` 等）走 `onGameDataWithKey`，
    `TRANS_PROTOBUF` 前缀单独识别，否则回退为裸业务数据；无法解码的裸文本/二进制也走官方
    `encodeGameData` 同款前缀分类（`OPEN_AUDIO0000`、`WL_ARM_Url0000` 等）并忽略 `wudpopen`；
    每条业务数据都回复 `BusinessDataConfirm`。
  - 宿主消息处理：`RequestLogin` → 主进程 `game:get-login-bridge` 一次性返回登录信息并按
    `OnCloudGameLogin` 回复；`RequestLoginPreLaunch`/`PipeState=1`/`SendResolutionByClient` →
    `SetIsWebPlatform("1")` + `OnCloudGameLoginPreLaunch`（含 FPS/DPI/物理分辨率/屏幕分辨率，
    以 `WxH` 解析云端分辨率，修改/无效时回退）；`RequestGamePadDevice` → `OnGamePadDeviceChange`；
    `InitPostWebView` → 记录并回复 `SetGameResolution`；其它隐私协议/用户中心/客服/热更新等
    仅安全记录/忽略。登录信息只发往云端游戏通道，日志只记录事件名和布尔/长度，不打印内容。
  - 云端控制：新增 `PipeState`（数字解析）、`SendResolutionByClient`（解析 `WxH`）与 `GameState`
    命令识别；`GameState` 按官方页面逻辑不作为 `isPreopen` 处理，仅去重记录。预开守卫按官方
    `isPreopen === 1` / `!isPreopen` 语义对齐。
  - 首帧设置：`<video>` 开始播放（或数据通道打开）后按官方 `firstFrame` 顺序发送
    `ResetVideoBitrate(上档码率)` → `autoBitrateAdjust(下档码率)` → `SetFps` →
    `SetGameResolution`，并在 3 秒后补发一次 `SetGameResolution`；`SDPInfo` 与鼠标坐标换算
    改用 `<video>` 实际 `videoWidth/videoHeight` 与 `clientWidth/clientHeight`。
  - 主进程新增受限 IPC `game:get-login-bridge`：仅接受主窗口 `wuwa://app/` 页面且要求本次
    启动成功后才返回；`data\game_bridge.json` 持久化随机 UUIDv7 `TraceId`（不含凭据）。
    离线单测新增 7 项（键值发送编码、BusinessData 解析、裸数据分类、分辨率/DPI/平台/登录/
    预登录/手柄载荷、命令名白名单、登录桥接主进程门禁、宿主消息与首帧设置静态断言）。
  - 真实账号下是否因此从登录背景进入游戏、登录桥接是否被云端接受、首帧设置与输入是否生效
    **仍未实测**；若仍停在背景，请把 0.3.5 的 `data\logs\app.log` 发给开发者（日志会显示是否
    收到 `RequestLogin`/`PipeState`/`SendResolutionByClient`、是否已回复登录/预登录与首帧设置）。
- **0.3.4**：针对“现在可以看到画面了，但只是一个界面、无法进入游戏”的反馈：
  - 对照官方 H5 SDK 5.15.2 的 `protoVersion` 处理顺序，补齐本机 `welink` 通道上此前漏发的
    `LocalIm`（`arg="1"`）与固定字节的 `ChannelType`（`arg="主通道"`、
    `data="501500001"`、`arg1="0"`、`arg2="23"`），再发送 `PackedData(SDPInfo)`；只有前两步
    发送成功才继续握手。首帧 `<video>` 开始播放时发送官方 `intercept_app`
    （`{"transFile":true,"transJson":true,"transTxt":false}`）。
  - 键鼠输入不再以“Pointer Lock 成功”为前提：画面已播放且 DataChannel 打开即可发送
    `CtrlMsg`；未锁定时按真实鼠标位置映射，锁定后按相对移动累积。点击画面会先发送这次点击
    再请求锁定；云端 `OnCursorData` 要求显示光标（或状态未知且用户未点锁定）时不会自动锁定。
  - 鼠标坐标按 `<video>` 的 `object-fit: contain` 内容区域扣除黑边后换算，修复此前按整个
    元素矩形换算导致的点击偏移；首次点击前先按点击坐标更新虚拟光标。
  - 接入官方 `OnCursorData`：`show`/`hide`、自定义 `.ico` 光标与热点（严格校验 base64/
    长度/热点范围）、`show` 时退出指针锁定、转为 `hide` 时在可操作状态下请求锁定；
    `NoInputNotify` 记录并标记、下次输入记录恢复；`OnAuthResult`/`ginput_level`/`PipeState`/
    `BitrateChange`/`swap_gs_info` 等改为去重 `server_note` 日志；重复 `protoVersion` 记录一次；
    `OnCursorPos` 与未知命令去重忽略/记录。
  - 新增输入诊断：每 5 秒汇总已发送的按键/鼠标/移动/滚轮/释放包数与字节数、指针锁定与
    云端光标状态；首次发送、锁定/解锁、锁定失败（3 秒内去重）、打开日志抽屉自动释放按键；
    `rtcStatusPlain` 增加锁定/光标/`localIm`/`channelType`/`intercept` 标记。
  - 离线单测补充 `LocalIm`/`ChannelType`/`intercept_app` 字节、`parseCursorIcon`、新服务器
    命令解析与视频内容区域/点击-锁定坐标换算测试。真实账号下修复是否让游戏接受输入并进入
    游戏**仍未实测**；若仍停在界面，请把 0.3.4 的 `data\logs\app.log` 发给开发者（其中会
    显示 `LocalIm`/`ChannelType`/`intercept_app` 是否发送、云端光标状态与输入包统计）。
- **0.3.3**：根据 0.3.2 真实日志定位“WebRTC/数据通道已连上但云端不下发视频”的原因：
  - 0.3.2 日志里实际有 **两个** `welink` DataChannel：本机 `createDataChannel` 的通道只有
    发送（READY/心跳），云端创建的另一个通道持续收到 6 条/216B 指令，但渲染进程没有监听
    `pc.ondatachannel`，因此从未解析到 `protoVersion`，也就没有发送 `PackedData(SDPInfo)`。
  - 对照官方 SDK 5.15.2 的普通浏览器流程确认：本机通道用于发送 READY/心跳/输入，云端创建的
    通道用于接收云端指令。0.3.3 新增 `pc.ondatachannel` → `setupRemoteDataChannel`，设置
    `binaryType = "arraybuffer"`（并兼容 Blob），把远端通道消息交给 `handleServerData`；
    收到 `protoVersion` 后经本机通道发送 `PackedData`。日志会显示云端数据通道打开、收到
    protoVersion、心跳响应以及修正后的卡点提示（区分未完成 protoVersion 握手与已发送
    PackedData 但云端未推流）。
  - 真实账号是否因此开始收到音视频 RTP 与正常显示仍**未实测**；若仍卡住，请把 0.3.3 的
    `data\logs\app.log` 发给开发者。离线单测与 Windows Electron 冒烟在 GitHub Actions 上验证。
- **0.3.2**：针对“握手已完成但一直卡在等待视频流、且看不到客户端日志”的反馈：
  - 舞台覆盖层和底部工具栏新增「查看运行日志 / 运行日志」抽屉，实时显示流程日志；主进程新增
    `app:log` IPC，把渲染进程与主进程/窗口事件（启动、页面加载失败、preload 错误、渲染进程
    退出、窗口关闭等）脱敏后追加到 `data\logs\app.log`（1 MiB 轮转）。界面底部清空按钮只清空
    当前显示，不影响落盘日志。
  - 对齐官方 DISPATCH 信令流程：`setLocalDescription` 后立即发送 offer，不再等待 ICE 收集完成，
    也不把本机候选追加进 offer（此前 GUI 会等待并拼候选，可能与 GS 不兼容）。
  - 增加脱敏诊断：原始/改写后的 offer 与 answer SDP 摘要、候选统计（仅类型/协议/数量）、ICE
    与信令状态、DataChannel 状态、远端轨道、`<video>/<audio>` 媒体事件和错误码、WebRTC
    `getStats` 摘要；等待画面 1.5/5/12/25 秒时输出统计与卡点提示（ICE 无成功候选对 / RTP 未到 /
    收到 RTP 未解码 / 已解码但 `<video>` 未播放等），12 秒后在覆盖层显示提示。
  - `<video>` 默认静音自动播放并显式监听/重试 `canplay`，音频仍由独立 `<audio>` 播放；
    覆盖层只在尚未播放画面时显示。
  - Electron 离线冒烟新增 `logFileOk`（确认 `data\logs\app.log` 实际写入）和 `webrtc`
    （本机创建 RTCPeerConnection、生成 offer、验证 H264/Opus、`stereo=1`、H265 剥离、
    `setLocalDescription` 接受改写 SDP、DataChannel 初始状态）检查。
  - 真实账号直播与输入仍未实测；0.3.2 只通过离线单测、Linux 语法检查与 Windows Electron
    离线冒烟。若仍卡住，请把 `data\logs\app.log` 脱敏后发给开发者定位。
  - 该版本的日志显示本机/云端双 DataChannel 中云端通道未被监听，已在 0.3.3 修复。
- **0.3.1**：所有本机数据改存到主程序目录下的 `data` 文件夹：`data\session.json` 保存登录会话，
  Electron 的 `userData`/`sessionData`（localStorage 设置与缓存）、`logs`、`crash-dumps`
  也重定向到 `data` 下；CLI 的默认会话和临时 SDP 同样放在主程序 `data` 下，不再默认使用
  `%USERPROFILE%\.cloud-wuwa-direct`、`%APPDATA%` 或系统临时目录。Electron 离线冒烟新增
  `dataDirOk` 检查（开发目录与打包后的 win-unpacked 都验证数据目录位于主程序旁）。
- **0.3.0**：从命令行原型升级为 Electron 桌面 GUI（登录/导入、时长卡片、启动设置、
  原生 WebRTC 视频/音频播放、键鼠输入、全屏/指针锁定、日志/错误横幅）；拆分浏览器安全协议/输入
  模块 `browser-protocol.mjs`、`browser-input.mjs` 与主进程流程 `game-flow.mjs`；新增 Electron
  冒烟测试、Electron-builder Windows zip 构建与离线单测。CLI 保留。
- **0.2.2**：`wlResourceData.bizData` 改为与官方 `WLCG.getBizData()` 一样输出 JSON **字符串**
  （之前误传对象，可能导致 `CommonStartGame` 返回 HTTP 400）；云接口出错时错误信息附带
  HTTP 状态与脱敏后的响应体片段，方便诊断 400 原因。

## 未验证项与已知限制

以下内容只基于官方前端代码的静态分析 + 离线单元测试（假 WebSocket/RTCPeerConnection/子进程）
+ Electron 界面离线冒烟，**没有用真实账号在真机上完整跑通过**：

1. **真实登录**：`cloud-game-sh.aki-game.com` 的 `Login` 是否接受仅凭 `sdkLogin`
   （无浏览器 cookie / 风控头）未验证；`send-code` 很可能返回 `code=41000` 要求 GeeTest v4。
   本工具不包含验证码求解；GUI/CLI 只支持手动填入官方页面验证结果。真实账号此前在 CLI 中
   `login send-code` / `login verify` / `wallet` / `nodes` 有成功输出，但真实启动尚未成功。
2. **真实下发 / HTTP 400**：`CommonStartGame` 的 `wlResourceData` / `bizData` / `cmdLine` 等字段
   按官方 web 端静态还原。0.2.2 已把 `bizData` 修正为 JSON 字符串，但真实账号重测是否因此通过
   **未验证**；若仍报 HTTP 400，请把界面/日志中脱敏后的响应体片段发给开发者继续定位。
   `providerType` 只支持 Welink (1)，霍山/腾讯通道未实现。
3. **浏览器 WebRTC 兼容性**：渲染进程使用 Chromium 原生 `RTCPeerConnection`（H264 + Opus，
   发送 SDP 在 `codecType=18` 时移除 H265 描述，并尝试添加 FEC/extmap/FEC-FR）。0.3.2 起已按官方
   DISPATCH 流程在 `setLocalDescription` 后立即发送 offer（不等待 ICE 收集、不追加本机候选），
   并以离线冒烟探针确认 Chromium 接受改写后的 offer；0.3.3 补齐官方流程中监听 GS 创建的远端
   DataChannel（`pc.ondatachannel`）以接收 `protoVersion` 等云端指令。但真实 offer/answer、候选
   改写、GS 侧是否接受 Electron 的 SDP、实际 ICE 能否连通、修复后云端是否开始推送 RTP
   **仍未实测**；ARM 判断、无 FEC 降级路径仅由离线单测覆盖。若仍卡在“等待游戏画面”，请查看
   `data\logs\app.log` 里的 SDP 摘要、ICE 状态、云端数据通道与统计提示。
4. **网络连通**：只使用 host candidate（无 STUN/TURN）；answer 中的候选 IP/端口按官方 `BH()`
   逻辑改写为解析出的 GS 地址，能否直连取决于本机到 GS 的 UDP 可达性。
5. **流媒体链路**：DataChannel 的 `READY`（1 秒）、心跳（2 秒）、`protoVersion -> LocalIm ->
   ChannelType -> PackedData`（`encodeURI(packedData)` 字节 + SDPInfo）、首帧 `intercept_app`、
   业务数据确认、`OnCursorData`/`NoInputNotify`、退出命令字节来自官方前端常量与 5.15.2 SDK
   静态分析；Chromium 能否正确接收/解码云端 H264 视频与 Opus 音频、`<video>` 自动播放策略在
   Windows 上的实际表现**未实测**（0.3.2 已默认静音视频、补齐媒体事件/错误日志与统计提示）。
   0.3.4 补齐的 `LocalIm`/`ChannelType`/`intercept_app` 是否能让云端把画面从启动界面推进到
   游戏内、云端是否真的下发 `OnCursorData`/`NoInputNotify` 均为**未实测**。0.3.5 新增的官方
   宿主消息层（`OnCloudGameLogin`/`OnCloudGameLoginPreLaunch`/`OnGamePadDeviceChange`、
   `DataToGameWithKey` 重发与确认、`BusinessData` 解析、首帧码率/帧率/分辨率设置）基于官方
   页面与 SDK 静态还原；使用者已反馈 0.3.5 “可以进游戏了”，但 CI 本身不访问线上服务。
   0.3.6 的启动器/游戏双窗口分离、按所选分辨率展开窗口（含高 DPI 与屏幕限制）、
   Esc/Alt 原样发送以及官方风格登录卡片**仍待进一步实机验证**；0.3.7 把全部游戏内分辨率参数
   改为取启动器设置、固定工具栏排除在视频尺寸外并隐藏服务器地址。0.3.8 的 Raw Input 相对
   鼠标捕获、视频内容区（不含底部工具栏）居中限位与视角连续旋转已由使用者实机确认正常；
   0.3.8 的日志纯文件化、启动器自动隐藏/恢复和干净区服标签仍需结合实机确认。0.3.11 的
   Win+Shift 按下即释放/重新锁定、释放瞬间画面内显示光标、Ctrl/Alt 透传和启动器大段说明删除
   **尚未实机验证**；若解锁时鼠标/光标显示、组合键冲突或界面仍有异常，请反馈
   `data\logs\app.log` 对应片段和现象。0.3.10 的默认「超清」首帧参数、0.3.12 修复后的首帧
   握手等待/重试、`SDKHeartBeat`、`BitrateChange` 反馈、底部工具栏画质与 30/60 帧率按钮
   在真实游戏画面/鼠标锁定/释放/全屏下的点击交互、云端是否即时采纳
   `ResetVideoBitrate` → `autoBitrateAdjust` 与 `SetFps` 切换以及启动器设置同步**尚未实机验证**；
   若进入游戏仍偏糊、画质/帧率切换无效果或按钮/光标异常，请反馈 `data\logs\app.log` 中
   `云端启动参数已生成`、首帧设置、`SDKHeartBeat`、`BitrateChange` 片段。
6. **输入协议**：键盘/鼠标 `CtrlMsg` 的 protobuf 编码、action 编号、坐标换算与
   光标显示/隐藏逻辑按官方 H5 SDK 静态还原；0.3.6 已完全移除 Pointer Lock，仅游戏窗口 F11
   为本地全屏快捷键，Esc/Alt 原样发送给游戏。0.3.7 曾用 `ClipCursor` 限制窗口客户区，但实机
   反馈系统光标到达边缘后视角无法继续转动；0.3.8 改用 Raw Input 读取相对位移并经
   `updateLockedMouseState` 拆分累积（`native/MouseLock.cs` 仅在 CI 做编译、`--self-test`，
   本机静态检查与离线冒烟未在真实 DX 游戏窗口中验证 Raw Input / `ClipCursor` / 居中 /
   多显示器 / 前台焦点切换行为）。使用者已反馈 0.3.8 的鼠标居中锁定与游戏画面转动正常；
   0.3.11 的 Win+Shift 组合键在真实桌面环境是否被系统 Win 快捷键拦截、按下即释放后画面内
   光标是否立即可见、重新锁定及 Ctrl/Alt 原样透传是否完全符合预期**未实测**。0.3.13 新增
   Xbox/PS 手柄识别、`CtrlMsgV2`/旧 `CtrlMsg` 状态同步、`OnGamePadDeviceChange` 回复、`swap_gs_info`
   协议切换与 `OnOthers` 震动转发，但**没有在实体手柄和真实游戏内验证**映射、死区、扳机/摇杆、
   震动效果、热插拔或协议切换行为（仅由离线单测覆盖）。0.3.14 新增 `ClipBoardCopy`/`ClipBoard`/
   `OnOthers clipboard`/`ARM_CLIP_DATA0` 剪贴板写入、`ExitGame` 退出确认卡片与 `ServerMessage`
   日志，但真实游戏何时发送这些消息、系统剪贴板是否可写、退出确认后游戏侧是否正常结束均**未实机验证**；
   `OnAuthResult`/`ginput_level` 因官方 SDK 当前未定义语义，仍只做安全去重日志。0.3.15 的画质增强 Beta
   本地 WebGL2 超分仅在离线单测/静态断言中覆盖，真实账号 `qualityEnhancement=1` 下发、GPU 渲染效果与
   性能、游戏内切换及重连自动恢复均**未实机验证**；官方远程 shader/colorEnhance 配置不可得，未实现。
   0.3.16 的未聚焦忽略鼠标、点击画面自动锁定、光标持续居中/释放居中与滚轮 `deltaY`/window 监听修复
   仅在离线单测/静态断言中覆盖，真实桌面焦点切换、鼠标居中/解锁位置与游戏内滚轮翻页**未实机验证**。
   0.3.17 的底栏极简状态与实时带宽显示只经 `network-speed` 单测、静态断言和 Electron 离线冒烟验证；
   真实账号下底栏排版、带宽数值与官方页面显示对照、切换画质/断线重连后的刷新与重置**未实机验证**。
7. **功能范围**：0.3.13 已实现连接恢复/线路轮换、`authV2`+`auth` 恢复握手、`GameRestart` 等待、
   `NoInputNotify` 自动保活、手柄与本地 Fe `6125` 日志；0.3.14 增加剪贴板写入、`ExitGame` 退出确认
   与 `ServerMessage` 日志；0.3.15 增加画质增强 Beta 本地 WebGL2 超分；0.3.16 修复鼠标焦点门禁、
   点击画面自动锁定、光标持续居中/解锁居中与滚轮输入；0.3.17 精简底栏状态并新增基于
   `inbound-rtp` 视频接收字节的实时带宽显示。上述均为静态还原与离线测试，
   **真实账号/真实网络/真实外设下尚未实测**；
   `keepLive` 仍按官方无回包处理（仅去重日志）；剪贴板日志永不记录文本内容，本版也不读取系统
   剪贴板；Fe 统计只在本地 `app.log` 输出，**不上报云端、不做任何外部统计上传**；没有移动端/
   触摸输入。收到云端 `exit` 后按版本记录并回到启动器或停止。
8. **GeeTest/风控**：不自动破解验证码；登录/发码被风控拒绝时只能按官方流程人工处理。

## 测试与 CI

- 离线单元测试：`npm test`（`node --test`），覆盖常量/协议编解码、`quality`（0.3.10：官方
  超清/均衡档位默认与标签、实时切换 `ResetVideoBitrate` → `autoBitrateAdjust` 包顺序/载荷、
  旧设置迁移；0.3.12 增补官方 30/60 帧率选项与归一化）、H5 登录与脱敏、云 API 客户端、
  测速、Node Werift 客户端、answer SDP 改写、播放参数、UDP 转发，以及 0.3.0 新增的
  `browser-protocol`（SimpleCmd/PackedData/SDP 改写/服务器命令；0.3.4 增补
  `LocalIm`/`ChannelType`/`intercept_app`、`parseCursorIcon`、`OnCursorData`/`NoInputNotify`
  等解析；0.3.5 增补 `DataToGameWithKey`、首帧设置命令、`PipeState`/`SendResolutionByClient`/
  `GameState`、`parseBusinessDataPayload`、`classifyRawGameData`、分辨率/DPI/平台/登录/
  预登录/手柄载荷与消息名白名单）、`browser-input`（InputOPData 编码/键鼠归一化/鼠标状态；
  0.3.4 增补 `computeVideoContentRect` 去黑边；0.3.6 增补 Esc 27/左右 Alt 164/165 归一化断言；
  0.3.8 增补 `updateLockedMouseState` 批量位移拆分、边缘持续累积、渲染矩形缩放与空输入复用
  状态用例；0.3.9 增补 Win+Shift+Alt 组合键识别与 Ctrl 不参与用例；0.3.11 更新为 Win+Shift
  并断言 Alt 不参与组合键；0.3.16 增补 `normalizeWheelValue` 标准 `deltaY` 优先与旧属性回退用例）、`network-speed`（0.3.17 新增：`inbound-rtp` 视频流求和与音频/非入站过滤、1000ms
  间隔、`bytesReceived` 差速与 0.48/0.52 MB/s 格式化、计数器/时钟回退重置与 `-- MB/s` 占位）、
  `game-flow`（启动流程/排队/取消/摘要脱敏；0.3.7 增补进度与启动摘要只含区服/
  线路标签、不出现 IP/端口）、`window-layout`（0.3.6 新增：目标分辨率内容区、高 DPI DIP 换算、
  超大分辨率在 workArea 内等比缩小、窗框扣除与默认 1080p 回退；0.3.7 增补固定 48px 工具栏
  位于视频区之外、极大分辨率缩放与极小工作区工具栏压缩用例）、`server-label`（0.3.7 新增：
  区服/线路标签与 IPv4/IPv6/端口脱敏，防误伤版本号/文本；0.3.8 断言回退标签统一为
  「首选线路」；0.3.17 增补 `formatServerRegion` 区域标签/清洗/截断断言）、`gui-package`（页面 ID/预加载通道/打包配置静态检查；0.3.4 增补官方握手
  顺序；0.3.5 增补登录桥接主进程门禁、宿主消息与首帧设置；0.3.6 增补双窗口角色鉴权与
  bootstrap 门禁、独立游戏窗口尺寸/菜单移除、无 Pointer Lock、Esc/Alt 直通、官方风格登录
  卡片与本地 logo 等静态断言；0.3.7 增补提示位于固定工具栏、启动器分辨率贯穿全部游戏协议、
  隐藏服务器地址、原生鼠标锁定辅助程序源码/构建/打包/预加载/默认锁定/组合键切换断言；
  0.3.8 重写为日志纯文件化（无日志 UI）、启动器自动隐藏/恢复且无全屏、Raw Input 辅助程序
  stdout `delta`/重置/视频内容区 ClipCursor 与居中、`updateMouseLockRect` IPC、渲染进程
  内容区归一化矩形同步、相对鼠标模式与纯逻辑辅助程序断言；0.3.9 更新为 Win+Shift+Alt
  组合键、按下即释放、释放后画面内显示系统光标、移除启动器大段说明并更新工具栏提示；
  0.3.11 将组合键与各处提示更新为 Win+Shift、Alt 不参与；
  0.3.10 增补默认超清画质、旧设置迁移、浮动画质按钮与锁定禁用、实时切换包
  顺序/不重连、`game:report-quality` 角色门禁与启动器同步断言；0.3.12 改为底部工具栏画质/
  帧率按钮与向上面板、首帧握手等待/重试/SDKHeartBeat/定时器清理、`BitrateChange` 解析、
  `SetFps` 实时切换、`game:report-fps` 门禁与启动器 30/60 帧率同步、官方 SD/HD 标签），以及 0.3.2 新增的
  `diagnostics`（脱敏 SDP/WebRTC 统计摘要与不泄漏地址/凭据）和 `log-sanitize`（日志脱敏、
  单行化与截断；0.3.7 增补 IP 兜底脱敏）。0.3.13 新增 `reconnect-policy`（退避/60 秒窗口/
  线路轮换/`gsIpList` 清洗）、`gamepad`（识别、DS4/XInput 映射、死区/轴换算、V2/旧版 diff、
   震动解析）、`fe-stats`（官方 Fe 公式、去重与 20 秒 `6125 -` 日志），并在
  `browser-protocol`/`browser-input`/`game-flow` 增补 `authV2`/`auth`、`RestartGame`、
  `GameRestart` 分隔符规则、`swap_gs_info`、`OnOthers` 震动、`NoInputNotify`、`keepLive`、
  `CtrlMsgV2`/`InputOPDataV2`/手柄连接与线路清洗用例；`gui-package` 增补重连/重启覆盖层、
  `authV2` 恢复、保活、手柄轮询/事件/震动/协议重置与 Fe `6125` 本地日志静态断言。
  0.3.14 在 `browser-protocol` 增补 `parseGameMessageJson`、`ServerMessage` 三字段清洗截断、
  `ClipBoard`、`OnOthers clipboard` 与 `ARM_CLIP_DATA0` 原文解析用例；`gui-package` 增补
  `game:write-clipboard` 通道与角色门禁/长度上限/不记录内容、剪贴板来源、`ExitGame` 确认与
  输入/鼠标锁定/覆盖层守卫、`ServerMessage` 结构化日志的静态断言。0.3.15 新增
  `super-resolution`（支持矩阵、严格布尔、5-tap 高斯核归一化/对称性、shader 自包含与 uniform、
  `FrameEnhancer` 假 WebGL2 绘制/停止/上下文丢失/失败回退），`gui-package` 增补叠加 canvas/CSS、
  启动器复选框与设置读写、本地检测日志不泄漏 sdkData、自动开启/手动切换/锁定禁用/失败回退/重连
  清理、`game:report-super-resolution` 角色门禁与启动器同步的静态断言。0.3.16 在 `gui-package` 增补
  辅助程序 `relative/absolute` 模式、持续居中/释放居中、`isGameWindowFocused` 焦点门禁、
  `clearPendingMouse`、点击内容区自动锁定与 window 滚轮监听的静态断言。0.3.17 在 `gui-package`
  更新底栏状态断言（只显示区域名与连接状态，不含线路/画质/鼠标/Esc/Alt 提示），并增补
  `#stageNetSpeed` 元素/样式、`serverRegion` bootstrap 字段、`inbound-rtp` 采样及连接生命周期
  清理的静态断言。**不访问任何线上接口**。
- `.github/workflows/direct-stream.yml`：`ubuntu-latest` + Node 24，安装依赖、`node --check`
  语法检查（含 `src/window-layout.mjs`、`src/server-label.mjs` 与测试）、`npm test`。
- `.github/workflows/direct-stream-build.yml`：`windows-latest` + Node 24，安装依赖并运行离线测试；
  在 Windows 用系统 `csc.exe` 编译 `native/MouseLock.cs` 为 `build/native/CloudWutheringWavesMouseLock.exe`
  并运行 `--self-test`；运行 Electron 离线冒烟（`electron . --smoke-test <file>`，检查 `wuwa://app`
  协议、预加载 API、无 Node 全局变量、会话摘要不含 token/手机号、`userData`/`sessionData` 位于
  主程序 `data` 文件夹、`launcherRole` 确认启动器角色、`bootstrapGated` 确认启动器被拒绝读取
  游戏 bootstrap、`logFileOk` 确认 `data\logs\app.log` 已写入、`mouseLockHelper` 确认原生鼠标
  锁定辅助程序可执行、`webrtc` 离线协商探针通过等）；用 `electron-builder` 打 Windows x64 zip
  `cloud-wuthering-waves-pc-client-<version>-win-x64.zip`（校验包内包含
  `resources/native/CloudWutheringWavesMouseLock.exe`）；另外保留下载/校验 FFmpeg、编译
  `CloudWutheringWavesPCClient.exe` 启动器的 CLI 便携包 `cloud-wuthering-waves-pc-client-cli-<version>-win-x64.zip`；
  两个 zip 与 `MD5SUMS.txt` 一起发布到滚动预发布 `direct-stream-latest`。CI 仅运行离线测试、
  辅助程序 `--self-test` 与离线冒烟，不验证真实账号、直播与游戏内输入。
