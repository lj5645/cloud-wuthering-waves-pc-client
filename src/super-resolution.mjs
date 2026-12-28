// Local WebGL2 enhancement for the game <video> element.
// The official page enables 画质增强 Beta from host SDK messages (6449/6545)
// and renders with a cloud-configured proprietary shader. This direct client
// does not have the official SDK, and current official bundles no longer send
// a qualityEnhancement field in launch data. Instead this module applies a
// local 3x3 Gaussian unsharp-mask pass over the existing video whenever
// WebGL2 is available, so the input/audio/WebRTC pipeline is untouched and
// failures can fall back to the raw video immediately.

export const SUPER_RESOLUTION_LEVEL = 2;
export const SUPER_RESOLUTION_LABEL = "画质增强 Beta";

export const SUPER_RESOLUTION_DEFAULTS = Object.freeze({
  blurKernelSize: 3,
  sigma: 1.2,
  sharpenFactor: 1.0,
  stride: 1,
  threshold: 1 / 255,
});

export function normalizeSuperResolutionEnabled(value) {
  return value === true;
}

const SOFTWARE_WEBGL_RENDERER_PATTERN =
  /swiftshader|llvmpipe|softpipe|\bsoftware\b|microsoft basic render|basic render driver|\bwarp\b|swangle/i;

// Read the hardware renderer string for diagnostics and software-renderer
// detection. Some environments hide WEBGL_debug_renderer_info; fall back to
// the standard RENDERER parameter and treat unknown as hardware (the frame
// watchdog still guards performance at runtime).
export function readWebGlRenderer(gl) {
  if (
    !gl ||
    typeof gl.getExtension !== "function" ||
    typeof gl.getParameter !== "function"
  ) {
    return "";
  }
  try {
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    if (extension) {
      const value = gl.getParameter(extension.UNMASKED_RENDERER_WEBGL);
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 160);
    }
  } catch {
    // fall through to the standard RENDERER parameter
  }
  try {
    const value = gl.getParameter(gl.RENDERER);
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 160);
  } catch {
    // renderer string is optional
  }
  return "";
}

export function isSoftwareWebGlRenderer(renderer) {
  return typeof renderer === "string" && SOFTWARE_WEBGL_RENDERER_PATTERN.test(renderer);
}

export function isSuperResolutionEligible(capabilities = {}) {
  return capabilities?.webgl2 === true && capabilities?.softwareRenderer !== true;
}

export function getSuperResolutionSupport(capabilities = {}) {
  const webgl2 = capabilities?.webgl2 === true;
  const supported = webgl2 && capabilities?.softwareRenderer !== true;
  return {
    level: SUPER_RESOLUTION_LEVEL,
    eligible: supported,
    webgl2,
    supported,
  };
}

// Normalized symmetric 1D Gaussian taps (exp(-d^2 / (2*sigma^2))). The
// FrameEnhancer uses the default 3-tap kernel to build separable 3x3 Gaussian
// weights (center, axial, diagonal) for the unsharp-mask pass.
export function computeBlurKernel(size = SUPER_RESOLUTION_DEFAULTS.blurKernelSize, sigma = SUPER_RESOLUTION_DEFAULTS.sigma) {
  let taps = Math.round(Number(size));
  if (!Number.isFinite(taps) || taps < 3) taps = SUPER_RESOLUTION_DEFAULTS.blurKernelSize;
  if (taps > 9) taps = 9;
  if (taps % 2 === 0) taps += 1;
  let s = Number(sigma);
  if (!Number.isFinite(s) || s <= 0) s = SUPER_RESOLUTION_DEFAULTS.sigma;
  const half = Math.floor(taps / 2);
  const weights = new Array(half + 1);
  weights[0] = 1;
  let total = 1;
  for (let d = 1; d <= half; d += 1) {
    const weight = Math.exp(-(d * d) / (2 * s * s));
    weights[d] = weight;
    total += 2 * weight;
  }
  const kernel = new Float32Array(taps);
  for (let d = 0; d <= half; d += 1) {
    const normalized = weights[d] / total;
    kernel[half + d] = normalized;
    kernel[half - d] = normalized;
  }
  return kernel;
}

export const SUPER_RESOLUTION_VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;

void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const SUPER_RESOLUTION_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTexture;
uniform vec2 uTexel;
uniform float uStride;
uniform vec3 uKernel;
uniform float uSharpen;
uniform float uThreshold;

float luma(vec3 color) {
  return dot(color, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec2 stepUv = uTexel * max(1.0, uStride);
  vec2 tx = vec2(stepUv.x, 0.0);
  vec2 ty = vec2(0.0, stepUv.y);
  vec3 center = texture(uTexture, vUv).rgb;
  vec3 axial =
    texture(uTexture, vUv + tx).rgb +
    texture(uTexture, vUv - tx).rgb +
    texture(uTexture, vUv + ty).rgb +
    texture(uTexture, vUv - ty).rgb;
  vec3 diagonal =
    texture(uTexture, vUv + tx + ty).rgb +
    texture(uTexture, vUv + tx - ty).rgb +
    texture(uTexture, vUv - tx + ty).rgb +
    texture(uTexture, vUv - tx - ty).rgb;
  vec3 blurred = center * uKernel.x + axial * uKernel.y + diagonal * uKernel.z;
  vec3 detail = center - blurred;
  float edge = max(uThreshold, 0.0001);
  float gate = smoothstep(edge, edge * 2.0, abs(luma(detail)));
  vec3 enhanced = clamp(center + detail * uSharpen * gate, 0.0, 1.0);
  outColor = vec4(enhanced, 1.0);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("无法创建着色器");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || "着色器编译失败";
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

export class FrameEnhancer {
  constructor({ video, canvas, onError = null, sigma, sharpenFactor, stride, threshold } = {}) {
    this.video = video || null;
    this.canvas = canvas || null;
    this.onError = typeof onError === "function" ? onError : null;
    const defaults = SUPER_RESOLUTION_DEFAULTS;
    const parsedSigma = Number(sigma);
    this.sigma = Number.isFinite(parsedSigma) && parsedSigma > 0 ? parsedSigma : defaults.sigma;
    const parsedSharpen = Number(sharpenFactor);
    this.sharpenFactor =
      Number.isFinite(parsedSharpen) && parsedSharpen >= 0 ? parsedSharpen : defaults.sharpenFactor;
    const parsedStride = Number(stride);
    this.stride =
      Number.isFinite(parsedStride) && parsedStride >= 1 ? Math.floor(parsedStride) : defaults.stride;
    const parsedThreshold = Number(threshold);
    this.threshold =
      Number.isFinite(parsedThreshold) && parsedThreshold >= 0
        ? parsedThreshold
        : defaults.threshold;
    // 3x3 Gaussian blur derived from the normalized 3-tap Gaussian:
    // center = g2^2, axial = g2*g1, diagonal = g1^2 (sums to (g2+2*g1)^2 = 1).
    const taps = computeBlurKernel(3, this.sigma);
    const side = taps[0];
    const middle = taps[1];
    this.kernel = new Float32Array([middle * middle, middle * side, side * side]);

    this.gl = null;
    this.program = null;
    this.vertexBuffer = null;
    this.texture = null;
    this.positionLocation = -1;
    this.locations = null;
    this.renderer = "";
    this.frameCount = 0;
    this._running = false;
    this._visible = false;
    this._failed = false;
    this._failureNotified = false;
    this._contextLost = false;
    this._listenersAttached = false;
    this._frameCallbackId = 0;
    this._rafId = 0;
    this.lastError = "";

    this._onContextLost = (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      this._contextLost = true;
      this.gl = null;
      this.program = null;
      this.vertexBuffer = null;
      this.texture = null;
      this.locations = null;
      if (this._running) this._fail("WebGL2 上下文丢失");
    };
    this._onContextRestored = () => {
      this._contextLost = false;
      this.gl = null;
      this.program = null;
      this.vertexBuffer = null;
      this.texture = null;
      this.locations = null;
    };
  }

  get running() {
    return this._running;
  }

  start() {
    if (!this.video || !this.canvas) {
      this.lastError = "缺少视频或画布";
      return false;
    }
    if (this._running) return true;
    if (!this._init()) return false;
    this._failed = false;
    this._failureNotified = false;
    this._visible = false;
    this.lastError = "";
    this._running = true;
    this._draw();
    if (!this._running) return false;
    this._scheduleFrame();
    return true;
  }

  resume() {
    if (!this.video || !this.canvas) return false;
    if (!this._running) return this.start();
    this._draw();
    if (this._running) this._scheduleFrame();
    return this._running;
  }

  stop() {
    this._running = false;
    this._visible = false;
    if (
      this._frameCallbackId &&
      this.video &&
      typeof this.video.cancelVideoFrameCallback === "function"
    ) {
      try {
        this.video.cancelVideoFrameCallback(this._frameCallbackId);
      } catch {
        // ignore cancel errors
      }
    }
    this._frameCallbackId = 0;
    if (this._rafId && typeof cancelAnimationFrame === "function") {
      try {
        cancelAnimationFrame(this._rafId);
      } catch {
        // ignore cancel errors
      }
    }
    this._rafId = 0;
    if (this.canvas) {
      try {
        this.canvas.hidden = true;
      } catch {
        // ignore DOM errors
      }
    }
  }

  destroy() {
    this.stop();
    if (
      this._listenersAttached &&
      this.canvas &&
      typeof this.canvas.removeEventListener === "function"
    ) {
      try {
        this.canvas.removeEventListener("webglcontextlost", this._onContextLost, false);
        this.canvas.removeEventListener("webglcontextrestored", this._onContextRestored, false);
      } catch {
        // ignore DOM errors
      }
    }
    this._listenersAttached = false;
    this.gl = null;
    this.program = null;
    this.vertexBuffer = null;
    this.texture = null;
    this.locations = null;
  }

  _init() {
    if (this._contextLost) {
      this.lastError = "WebGL2 上下文丢失";
      return false;
    }
    if (this.gl && this.program && this.texture && this.vertexBuffer) return true;
    let gl;
    try {
      gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
        powerPreference: "high-performance",
        // Stay on the normal compositor path. desynchronized:true can commit
        // the overlay outside the video frame's vsync and look like judder or
        // tearing during fast motion; the official enhancement canvas also
        // uses the default context attributes.
        failIfMajorPerformanceCaveat: true,
      });
    } catch (err) {
      this.lastError = `WebGL2 初始化失败：${String(err?.message || err).slice(0, 120)}`;
      return false;
    }
    if (!gl) {
      this.lastError = "WebGL2 不可用（硬件加速不可用）";
      return false;
    }
    const renderer = readWebGlRenderer(gl);
    if (isSoftwareWebGlRenderer(renderer)) {
      this.lastError = `WebGL2 使用软件渲染，已禁用画质增强：${renderer}`;
      return false;
    }
    this.renderer = renderer;
    let vertexShader = null;
    let fragmentShader = null;
    let program = null;
    let buffer = null;
    let texture = null;
    let ok = false;
    try {
      vertexShader = compileShader(gl, gl.VERTEX_SHADER, SUPER_RESOLUTION_VERTEX_SHADER);
      fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, SUPER_RESOLUTION_FRAGMENT_SHADER);
      program = gl.createProgram();
      if (!program) throw new Error("无法创建着色器程序");
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || "着色器程序链接失败");
      }
      const positionLocation = gl.getAttribLocation(program, "aPos");
      if (positionLocation < 0) throw new Error("缺少 aPos 顶点属性");
      buffer = gl.createBuffer();
      if (!buffer) throw new Error("无法创建顶点缓冲");
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      texture = gl.createTexture();
      if (!texture) throw new Error("无法创建视频纹理");
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      const locations = {
        texture: gl.getUniformLocation(program, "uTexture"),
        texel: gl.getUniformLocation(program, "uTexel"),
        stride: gl.getUniformLocation(program, "uStride"),
        kernel: gl.getUniformLocation(program, "uKernel"),
        sharpen: gl.getUniformLocation(program, "uSharpen"),
        threshold: gl.getUniformLocation(program, "uThreshold"),
      };
      if (Object.values(locations).some((location) => location === null || location === undefined)) {
        throw new Error("缺少着色器 uniform");
      }
      this.gl = gl;
      this.program = program;
      this.vertexBuffer = buffer;
      this.texture = texture;
      this.positionLocation = positionLocation;
      this.locations = locations;
      if (
        !this._listenersAttached &&
        this.canvas &&
        typeof this.canvas.addEventListener === "function"
      ) {
        this.canvas.addEventListener("webglcontextlost", this._onContextLost, false);
        this.canvas.addEventListener("webglcontextrestored", this._onContextRestored, false);
        this._listenersAttached = true;
      }
      ok = true;
      return true;
    } catch (err) {
      this.lastError = `WebGL2 初始化失败：${String(err?.message || err).slice(0, 160)}`;
      return false;
    } finally {
      if (vertexShader) gl.deleteShader(vertexShader);
      if (fragmentShader) gl.deleteShader(fragmentShader);
      if (!ok) {
        if (program) gl.deleteProgram(program);
        if (buffer) gl.deleteBuffer(buffer);
        if (texture) gl.deleteTexture(texture);
      }
    }
  }

  _scheduleFrame() {
    if (!this._running || !this.video) return;
    if (this._frameCallbackId || this._rafId) return;
    if (typeof this.video.requestVideoFrameCallback === "function") {
      try {
        this._frameCallbackId = this.video.requestVideoFrameCallback(() => {
          this._frameCallbackId = 0;
          if (!this._running) return;
          this._draw();
          if (this._running) this._scheduleFrame();
        });
        return;
      } catch {
        // fall back to requestAnimationFrame
      }
    }
    if (typeof requestAnimationFrame === "function") {
      this._rafId = requestAnimationFrame(() => {
        this._rafId = 0;
        if (!this._running) return;
        this._draw();
        if (this._running) this._scheduleFrame();
      });
    }
  }

  _draw() {
    if (!this._running || !this.gl || !this.program || !this.video || !this.canvas) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const width = Number(this.video.videoWidth) || 0;
    const height = Number(this.video.videoHeight) || 0;
    if (width < 1 || height < 1) return;
    if (Number(this.video.readyState) < 2) return;
    const gl = this.gl;
    if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
      this._fail("WebGL2 上下文丢失");
      return;
    }
    try {
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        this.video,
      );
      gl.viewport(0, 0, width, height);
      gl.useProgram(this.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.enableVertexAttribArray(this.positionLocation);
      gl.vertexAttribPointer(this.positionLocation, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.uniform1i(this.locations.texture, 0);
      gl.uniform2f(this.locations.texel, 1 / width, 1 / height);
      gl.uniform1f(this.locations.stride, this.stride);
      gl.uniform3f(this.locations.kernel, this.kernel[0], this.kernel[1], this.kernel[2]);
      gl.uniform1f(this.locations.sharpen, this.sharpenFactor);
      gl.uniform1f(this.locations.threshold, this.threshold);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      this.frameCount += 1;
      if (!this._visible) {
        this._visible = true;
        this.canvas.hidden = false;
      }
    } catch (err) {
      this._fail(`WebGL2 绘制失败：${String(err?.message || err).slice(0, 160)}`);
    }
  }

  _fail(reason) {
    const message = String(reason || "画质增强不可用").slice(0, 200);
    const wasRunning = this._running;
    this.stop();
    this._failed = true;
    this.lastError = message;
    if (!wasRunning && this._failureNotified) return;
    if (this._failureNotified) return;
    this._failureNotified = true;
    if (this.onError) {
      try {
        this.onError(message);
      } catch {
        // error callback must not break the fallback path
      }
    }
  }
}
