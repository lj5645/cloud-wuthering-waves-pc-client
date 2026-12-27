// Constants verified from the official 云·鸣潮 web page bundles
// (https://mc.kurogames.com/cloud/, index-d9a70bd6.js / modal-0a071ac8.js /
// user-panel-8c5f5d5c.js and the H5 SDK at https://usercenter.kurogames.com/pro/h5_sdk/).
// Everything here is public client-side configuration; no user credentials live in this file.

export const EXPERIMENT_VERSION = "0.3.26";

export const H5 = {
  apiBase: "https://sdkapi.kurogame.com/sdkcom",
  apiPrefix: "/v2",
  krVer: "1.9.0",
  sdkVersion: "2.1.2",
  defaultLang: "zh-Hans",
  defaultAcceptLanguage: "zh-Hans,zh-CN,zh",
  timeoutMs: 12000,
  pkg: "com.kurogame.mingchao",
  platform: "h5",
  channelId: "211",
  projectId: "G152",
  productId: "A1493",
  clientId: "vvkewnskrxxwfo0yi61cy24l",
  clientSecret: "g9ej0i1jf3y68wchb0ncm266",
  geetest: {
    // The SDK picks the overseas captcha id only when its env starts with OVERSEAS;
    // mainland production always uses this one.
    mainlandCaptchaId: "1dd87176b1565667de6f8add815425ed",
    overseasCaptchaId: "cc23fa71358ee21184fb702ddabfeb9f",
    langMap: { "zh-Hans": "zho", "zh-Hant": "zho-tw", ja: "jpn", en: "eng" },
  },
  codes: {
    success: 0,
    error: 1,
    needGeetest: 41000,
    needAntiAddiction: 13001,
    needJdVerify: 20009,
  },
  endpoints: {
    sysConf: "/sys/conf.lg",
    loginGetPhoneCode: "/login/getPhoneCode.lg",
    loginPhoneCode: "/login/phoneCode.lg",
    authGetToken: "/auth/getToken.lg",
    authPhoneToken: "/login/phoneToken.lg",
    authAccountToken: "/login/auto.lg",
    accLogin: "/login/accLogin.lg",
    emailLogin: "/login/emailPwd.lg",
    serverList: "/h5/server/list.lg",
    roleList: "/h5/role/list.lg",
    tokenCheck: "/heartbeat/tokenCheck.lg",
    statusCheck: "/heartbeat/statusCheck.lg",
    roleReport: "/user/game/role.lg",
    verify: "/user/id/verify.lg",
  },
};

export const CLOUD = {
  baseUrl: "https://cloud-game-sh.aki-game.com",
  appVersion: "3.4.0",
  platform: "web-pc",
  osForHeader: "web",
  timeoutMs: 12000,
  queuePollMs: 10000,
  codes: {
    success: 0,
    queuing: 1712,
    serverNotOpen: 304,
    serverMaintenance: 305,
    tokenDecryptFailed: 315,
    tokenExpired: 317,
    tokenSplitFailed: 319,
    tokenInvalid: 320,
    supplierQueuingLimitErr: 1404,
    commonQueueSizeLimit: 1710,
    commonQueueStartGameErr: 1725,
  },
  endpoints: {
    login: "/Login/Login",
    walletInfo: "/Message/WalletInfo",
    regionToScore: "/GamePlay/GetRegionToScore",
    commonStartGame: "/GamePlay/CommonStartGame",
    commonQueueInfo: "/GamePlay/CommonQueueInfo",
    cancelQueue: "/GamePlay/CancelQueue",
    nodeList: "/GamePlay/NodeList",
    setRegionSelectModel: "/GamePlay/CommonQueueSetRegionSelectModel",
  },
};

export const CLOUD_CODE_NAMES = {
  0: "success",
  304: "serverNotOpen",
  305: "serverMaintenance",
  315: "tokenDecryptFailed",
  317: "tokenExpired",
  319: "tokenSplitFailed",
  320: "tokenInvalid",
  1404: "supplierQueuingLimitErr",
  1710: "commonQueueSizeLimit",
  1712: "Queuing",
  1725: "commonQueueStartGameErr",
};

export const PAY_TYPE = {
  Free: 1,
  Pay: 2,
  Card: 3,
  Experience: 4,
};

export const PAY_TYPE_LABELS = {
  1: "free",
  2: "pay",
  3: "card",
  4: "experience",
};

export const REGION_SELECT_MODEL = {
  Default: 0,
  LowDelay: 1,
  FastEnter: 2,
};

export const PROVIDER_TYPE = {
  WELINK: 1,
  HUOSHAN: 2,
  TENCENT: 3,
};

export const CODEC_TYPE = {
  H264: 18,
  H265: 21,
};

export const WELINK = {
  tenantKey: "1853717215719854081",
  ispTenantKey: "12346579916134",
  gameId: "1853717365355843585600007",
  nodeId: "2001010",
  clientVer: "5.15.2.260605093408-wlweb-release",
  signalDomain: "wss://webrtc-signaling.vlinkcloud.cn",
  ispUrl: "https://paas-sdk.vlinkcloud.cn",
  ispTimeoutMs: 2000,
  speedConfigHosts: [
    "https://paas-sdk-config.vlinkcloud.cn",
    "https://paas-sdk-config-ks.vlinkcloud.cn",
  ],
  speedConfigTimeoutMs: 2000,
  speed: {
    tenantKey: "1853717215719854081",
    // md5(tenantKey + "H5"), also computed at runtime by speed.mjs.
    configPathHash: "4120124b338103132c4ac2f6b19e8e52",
    defaultNodeRefreshMs: 300000,
    defaultPingTimeoutMs: 500,
    defaultPingCount: 5,
    defaultPingMaxDownloadData: 1024,
  },
  signalingPath: "/ws-proxy",
  readyIntervalMs: 1000,
  heartbeatIntervalMs: 2000,
  sdkHeartbeatIntervalMs: 1000,
  launch: {
    version: "v1.0",
    platform: "Windows", // gamePlatformFormat() -> "Windows" for all desktop (PC) browsers
    fps: 60,
    dpi: 96,
    // Official quality tiers (modal-0a071ac8.js): UI 超清 = gear 1
    // (10000/5000 kbps, ~40MB/min) and 均衡 = gear 2 (8000/2000 kbps,
    // ~24MB/min). 0.3.10 defaults to 超清 so the stream starts high.
    bitRateGears: {
      1: {
        label: "超清",
        upperLimit: 10000,
        lowerLimit: 5000,
        estimatedMBPerMinute: 40,
      },
      2: {
        label: "均衡",
        upperLimit: 8000,
        lowerLimit: 2000,
        estimatedMBPerMinute: 24,
      },
    },
    defaultBitRateGear: 1,
    width: 1920,
    height: 1080,
    codecType: 18,
  },
};

// Exact heartbeat payload sent every 2s by the official web SDK:
// SimpleCmd { cmd: "测延时", arg: "1678084237667", arg1: "4" }
// (the timestamp string is hardcoded in the official bundle)
export const HEARTBEAT_BYTES = Uint8Array.from([
  10, 9, 230, 181, 139, 229, 187, 182, 230, 151, 182,
  18, 13, 49, 54, 55, 56, 48, 56, 52, 50, 51, 55, 54, 54, 55,
  34, 1, 52,
]);

// Exact exit payload sent by exitGame():
// SimpleCmd { cmd: "用户主动退出" }
export const EXIT_BYTES = Uint8Array.from([
  10, 18, 231, 148, 168, 230, 136, 183, 228, 184, 187, 229, 138, 168,
  233, 128, 128, 229, 135, 186,
]);

export const USER_AGENTS = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

export function defaultUserAgent(platform = process.platform) {
  return platform === "win32" ? USER_AGENTS.windows : USER_AGENTS.linux;
}
