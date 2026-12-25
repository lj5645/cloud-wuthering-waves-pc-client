# cloud-wuwa-direct（云·鸣潮无浏览器直连游戏流实验原型）

实验分支 `experiment/direct-stream` 下的原型：不套 Electron / 浏览器，用 Node.js 直接走
云·鸣潮网页版的 H5 手机号登录接口、云游戏调度接口，再通过 Welink 信令 + WebRTC
（`werift`）直连游戏服务器，拿到解密后的 RTP 后转发给本机 `ffplay` / `ffmpeg`。

> **重要说明**
> - 这是个人学习/实验性质的原型，与库洛游戏（Kuro Games）无关，也未经官方授权。
> - 可能违反云·鸣潮的用户协议/服务条款，账号风险自负；请只用自己的账号，并确保账号有
>   合法的免费/付费时长或卡片。
> - 本原型不包含验证码绕过、外挂、注入或任何绕过风控的逻辑；需要 GeeTest v4 验证码时，
>   必须由你在官方页面正常完成后把结果参数传入。
> - 整套“真实账号 + 真机直播”的链路**尚未实测验证**（见文末“未验证项”），请以实验心态使用。

## 它做什么

```
H5 手机号登录 API (sdkapi.kurogame.com/sdkcom/v2)
  └─ sendPhoneCode / phoneCode / getToken  ->  sdkLogin { token, cuid, ... }
云游戏 API (cloud-game-sh.aki-game.com)
  └─ Login / WalletInfo / (SetRegionSelectModel) / GetRegionToScore
     / CommonStartGame / CommonQueueInfo / CancelQueue
  └─ dispatchResult.dispatchMsg { auth, packedData, verify }  (Welink, providerType=1)
Welink 直连
  └─ GetIsp (单线列表时选择线路) -> wss://webrtc-signaling.vlinkcloud.cn/ws-proxy
  └─ { gsUrl } -> "connected to gs" -> { type: "offer", sdp } -> answer
  └─ werift RTCPeerConnection (H264 + Opus + DataChannel)
  └─ DataChannel SimpleCmd: READY / 2s 心跳 / protoVersion -> PackedData / 业务确认
本地播放/录制
  └─ 解密后的 RTP 通过 UDP 转发到本地端口
  └─ 生成 SDP 文件，调用 ffplay（默认）或 ffmpeg 录制
```

## 目录

```
experiment/direct-stream/
  cli.mjs                 命令行入口（conf/ping/login/wallet/nodes/start/cancel）
  package.json            独立依赖：werift@0.29.4，Node >= 22
  src/
    constants.mjs         公开的官方前端配置（H5/CLOUD/WELINK 常量、心跳/退出字节）
    cloud.mjs             云游戏 API 客户端、时长/卡片选择、区服整理
    h5login.mjs           H5 登录接口、GeeTest 参数、会话文件读写
    protocol.mjs          SimpleCmd protobuf、PackedData、SDP 改写、服务器命令解释
    speed.mjs             Welink 测速配置 + WebSocket ping 节点测速
    welink-client.mjs     Welink 信令 / werift 建连 / DataChannel 命令 / RTP 事件
    playback.mjs          answer SDP -> 本地 SDP、ffplay/ffmpeg 参数与子进程
    relay.mjs             本地 UDP RTP 转发（多目标、统计）
    util.mjs              uuidV7、脱敏、sleep/abort 等
  test/                    node:test 离线单元测试（不访问网络）
  launcher/CloudWuwaDirect.cs  Windows 免安装包的 exe 启动器源码（转调同目录 node.exe cli.mjs）
```

## 环境要求

- Node.js >= 22（CI 使用 Node 24，内置 `fetch` / `WebSocket` / `FormData`）
- `npm install` 安装 `werift`（纯 JS，无需编译）
- 播放/录制：Windows 免安装包已自带 `ffplay.exe` / `ffmpeg.exe`；从源码直接运行
  `node cli.mjs` 时需 PATH 中有 `ffplay` / `ffmpeg`（或用 `--player` / `--ffmpeg` 指定路径）

```bash
cd experiment/direct-stream
npm install
```

## Windows 免安装包

CI 工作流 `.github/workflows/direct-stream-build.yml` 在 `windows-latest` 上测试并打包，
产物为 `cloud-wuwa-direct-<version>-win-x64.zip`（Actions artifact `direct-stream-windows`
以及滚动预发布 `direct-stream-latest` 的附件，附 `MD5SUMS.txt`）。解压后目录里自带
`CloudWuwaDirect.exe`（启动器）、`node.exe`、`cli.mjs`、`src/`、`node_modules/`（含 werift）
和 `ffmpeg/`（`bin/ffmpeg.exe`、`bin/ffplay.exe` 及许可证），不需要另装 Node.js 或
FFmpeg。默认 `ffplay` / `ffmpeg` 会优先使用包内 `ffmpeg/bin` 下的可执行文件（`conf`
输出的 `media` 字段可确认实际路径），不依赖系统 PATH；`--no-player` 或自定义
`--player` / `--ffmpeg` 仍按传入命令处理。打包只额外依赖 Windows 自带的 .NET Framework
4.x（用于编译出的 `CloudWuwaDirect.exe` 启动器）。

**双击打开**：这是命令行原型、不是桌面窗口程序；直接双击 `CloudWuwaDirect.exe` 会打开
控制台并进入交互模式，显示帮助和 `CloudWuwaDirect>` 提示符，可直接输入 `conf`、`wallet`、
`login import --json login.json`、`start --dry-run` 等命令（`exit` 或 `quit` 关闭窗口）。
命令行的单次用法：

```powershell
cd cloud-wuwa-direct-0.2.2-win-x64
.\CloudWuwaDirect.exe help
.\CloudWuwaDirect.exe conf --json
.\CloudWuwaDirect.exe login import --json login.json
.\CloudWuwaDirect.exe wallet
.\CloudWuwaDirect.exe start --dry-run
.\CloudWuwaDirect.exe start
```

下面的 `node cli.mjs ...` 用法在免安装包里把 `node cli.mjs` 换成
`CloudWuwaDirect.exe` 即可（参数完全相同）。

## 使用步骤

```bash
# 1. 查看公开配置（不联网）
node cli.mjs conf
node cli.mjs conf --json

# 2. 手机号登录：发送验证码
node cli.mjs login send-code 13800138000
#    若提示需要 GeeTest v4（code=41000），先在官方 H5 页面/抓包拿到验证码结果，再传：
#    --lot-number <lot_number> --captcha-output <captcha_output> \
#    --pass-token <pass_token> --gen-time <gen_time>
#    或 --geetest-json <包含 lot_number/captcha_output/pass_token/gen_time 的 JSON 文件>
node cli.mjs login send-code 13800138000 --geetest-json geetest.json

# 3. 校验短信验证码换取 token 并保存会话（默认 ~/.cloud-wuwa-direct/session.json，权限 0600）
node cli.mjs login verify 13800138000 123456 [--geetest-json geetest.json]

#    也可以导入已有登录信息（支持 token/access_token/accessToken、cuid/userId、sdkLogin 等嵌套）
node cli.mjs login import --json login.json
node cli.mjs login import --token <t> --id <openid> --cuid <cuid> [--username U] [--phone P]

node cli.mjs login show          # 脱敏显示当前会话
node cli.mjs login logout        # 删除会话文件

# 4. 查询时长与节点
node cli.mjs wallet
node cli.mjs ping
node cli.mjs nodes               # 测速 + GetRegionToScore
node cli.mjs nodes --ping-results ping.json

# 5. 先 dry-run 看将要提交的参数
node cli.mjs start --dry-run --width 1920 --height 1080 --fps 60 --bitrate-gear 2

# 6. 真正开始：登录云端 -> 选服 -> 下发 -> WebRTC 直连 -> ffplay
node cli.mjs start --duration 60
node cli.mjs start --record out.mkv --no-player   # 只录制（ffmpeg -c copy）
node cli.mjs start --player "C:\ffmpeg\bin\ffplay.exe"

# 7. 排队中可取消（start 排队时也可按 Ctrl+C，会自动调用 CancelQueue）
node cli.mjs cancel
```

通用选项：`--json`（结构化输出）、`--session <file>`（会话文件，或环境变量
`CLOUD_WUWA_DIRECT_SESSION`）、`--verbose`（详细日志，含握手/信令/心跳详情）。

### start 选项

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `--width` `--height` | 1920 1080 | 画面分辨率（160..7680 / 120..4320） |
| `--fps` `--dpi` | 60 / 96 | 帧率与 DPI |
| `--bitrate-gear 1\|2` | 2 | 码率档位（1=10000，2=8000） |
| `--bitrate N` | 档位上限 | 覆盖具体码率 |
| `--codec 18` | 18 | 仅支持 H264 (18) |
| `--pay-type` | auto | auto/free/pay/card/experience |
| `--region-model 0\|1\|2` | 1 | 区域选择模型（1=低延迟） |
| `--no-set-region-model` | — | 不调用 SetRegionSelectModel |
| `--ping-results FILE` | — | 用已有测速结果，跳过在线测速 |
| `--dry-run` | — | 只打印提交参数，不开始 |
| `--duration SEC` | — | 连接后运行指定秒数自动结束 |
| `--no-player` / `--player CMD` | ffplay | 不启动/自定义播放器 |
| `--record FILE` `--ffmpeg CMD` | — / ffmpeg | ffmpeg 录制到文件 |
| `--port-video` `--port-audio` | 5004 / 5006 | 播放器本地 RTP 端口 |
| `--record-port-video` `--record-port-audio` | 5014 / 5016 | 录制器本地 RTP 端口 |
| `--sdp-dir DIR` `--keep-sdp` | 临时目录 | 自定义/保留生成的 SDP |
| `--queue-poll MS` | 10000 | 排队轮询间隔 |
| `--handshake-timeout MS` `--connect-timeout MS` | 30000 / 45000 | 信令握手 / 整体连接超时 |

### 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 正常结束（`--duration` 到时、播放器/录制器退出、服务器 `GameExit` 等） |
| 1 | 参数/接口/连接错误（含 `connect_timeout`、`ice_failed`） |
| 2 | 命令行参数错误、未知命令、需要 GeeTest 验证码 |
| 130 / 143 | 被 SIGINT / SIGTERM 中断（排队中会先取消排队） |

## 会话与隐私

- 会话只保存在本机会话文件（默认 `~/.cloud-wuwa-direct/session.json`，目录 0700、文件 0600），
  内容包括 `deviceId` 与 `sdkLogin`（token/cuid/openid/username/phone）。
- 日志与 `login show` 对手机号、token、clientSecret 做了脱敏；`--json` 输出不包含明文凭据。
- 本项目源码不包含任何账号、token 或短信验证码；不要把自己的会话文件分享给他人。

## 修复记录

- 0.2.2：`wlResourceData.bizData` 改为与官方 `WLCG.getBizData()` 一样输出 JSON **字符串**
  （之前误传对象，可能导致 `CommonStartGame` 返回 HTTP 400）；云接口出错时错误信息附带
  HTTP 状态与脱敏后的响应体片段，方便诊断 400 原因。

## 未验证项与已知限制

以下内容仅基于官方前端代码的静态分析 + 离线单元测试（假 WebSocket/RTCPeerConnection/子进程），
**没有用真实账号在真机上跑通过**：

1. **真实登录**：`cloud-game-sh.aki-game.com` 的 `Login` 是否接受仅凭 `sdkLogin`
   （无浏览器 cookie / 风控头）未验证；`send-code` 很可能直接返回 `code=41000` 要求
   GeeTest v4，本原型不内置验证码求解。
2. **真实下发**：`CommonStartGame` 的 `wlResourceData` / `bizData` / `cmdLine` 等字段按
   官方 web 端静态还原，真实服务端是否校验其它字段或版本头（`x-token`、appVersion 等）
   未验证；`providerType` 只支持 Welink (1)，霍山/腾讯通道未实现。
3. **WebRTC 兼容性**：`werift` 生成的 offer 只含 H264 (102) + Opus (111，附加 `;stereo=1`)
   与 DataChannel，**不含** flexfec/extmap/FEC-FR/RTX 等扩展；GS 端是否接受该 SDP 未验证。
4. **网络连通**：只用 host candidate（无 STUN/TURN）；answer 中的候选 IP/端口会按官方
   `BH()` 逻辑改写为解析出的 GS 地址，能否直连取决于本机到 GS 的 UDP 可达性。
5. **流媒体链路**：DataChannel 的 `READY`、2 秒心跳、`protoVersion -> PackedData`、
   业务数据确认、退出命令字节来自官方前端常量；GS 是否回发视频/音频 RTP、ffplay/ffmpeg
   能否正确解码生成的 SDP 均**未实测**。
6. **功能范围**：只做“接收 + 转发 + 播放/录制”。没有键鼠/手柄输入注入、没有断线重连/
   `GameRestart` 自动处理、没有 Fe 统计上报、没有 `OpenAudio/CloseAudio` 等完整 SDK 行为；
   收到 `restart` 只记录日志并继续等待，由用户重新运行。
7. **协议细节**：SimpleCmd、PackedData 的编码按官方 `jspb` 用法还原（field 3 为
   `encodeURI(packedData)` 的 UTF-8 字节），真实 GS 行为未验证。

## 测试与 CI

- 离线单元测试：`npm test`（`node --test`，Node 自动发现 `test/*.test.mjs`），覆盖常量/协议编解码、H5 登录与脱敏、
  云 API 客户端、测速、Welink 信令状态机（假 WS/PC/DC）、answer SDP 改写、播放参数、
  UDP 转发、真实 werift 构造 offer、CLI 参数解析等，**不访问任何线上接口**。
- CI：`.github/workflows/direct-stream.yml`（`workflow_dispatch` 或推送到
  `experiment/direct-stream` 且改动 `experiment/direct-stream/**` 时触发），在
  `ubuntu-latest` + Node 24 上执行 `npm install --ignore-scripts`、`node --check` 和 `npm test`。
- Windows 构建：`.github/workflows/direct-stream-build.yml` 在 `windows-latest` + Node 24 上
  运行同一套离线测试，下载并校验 Gyan.dev 的 FFmpeg release essentials（GPL v3，复制
  `ffmpeg.exe` / `ffplay.exe` 与许可证到 `ffmpeg/bin`），再用系统自带 `csc.exe` 编译
  `CloudWuwaDirect.exe`、复制 `node.exe` 与依赖打成 zip；随后对包内 ffmpeg/ffplay 执行
  `-version` 冒烟，并对 `CloudWuwaDirect.exe` 做 `help` / `conf --json` / 无参数交互模式
  （喂入 `exit`）冒烟，断言 `media.player` / `media.recorder` 指向包内路径。
- 按项目约定，所有编译/测试只在 GitHub Actions 上运行，本机只做 `node --check` 静态检查。
