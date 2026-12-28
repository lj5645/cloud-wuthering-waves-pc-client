import test from "node:test";
import assert from "node:assert/strict";

import {
  FrameEnhancer,
  SUPER_RESOLUTION_DEFAULTS,
  SUPER_RESOLUTION_FRAGMENT_SHADER,
  SUPER_RESOLUTION_LABEL,
  SUPER_RESOLUTION_LEVEL,
  SUPER_RESOLUTION_VERTEX_SHADER,
  computeBlurKernel,
  getSuperResolutionSupport,
  isSoftwareWebGlRenderer,
  isSuperResolutionEligible,
  normalizeSuperResolutionEnabled,
  readWebGlRenderer,
} from "../src/super-resolution.mjs";

test("画质增强 Beta gates on local WebGL2 support only", () => {
  assert.equal(SUPER_RESOLUTION_LEVEL, 2);
  assert.equal(SUPER_RESOLUTION_LABEL, "画质增强 Beta");
  assert.equal(isSuperResolutionEligible({ webgl2: true }), true);
  assert.equal(isSuperResolutionEligible({ webgl2: false }), false);
  assert.equal(isSuperResolutionEligible({ webgl2: "true" }), false);
  assert.equal(isSuperResolutionEligible({ webgl2: 1 }), false);
  assert.equal(isSuperResolutionEligible({ qualityEnhancement: 1 }), false);
  assert.equal(isSuperResolutionEligible({ webgl2: true, softwareRenderer: true }), false);
  assert.equal(isSuperResolutionEligible({}), false);
  assert.equal(isSuperResolutionEligible(null), false);
  assert.equal(isSuperResolutionEligible("webgl2"), false);

  assert.deepEqual(getSuperResolutionSupport({ webgl2: true }), {
    level: 2,
    eligible: true,
    webgl2: true,
    supported: true,
  });
  assert.deepEqual(getSuperResolutionSupport({ webgl2: false }), {
    level: 2,
    eligible: false,
    webgl2: false,
    supported: false,
  });
  assert.deepEqual(getSuperResolutionSupport({}), {
    level: 2,
    eligible: false,
    webgl2: false,
    supported: false,
  });
  assert.deepEqual(getSuperResolutionSupport({ qualityEnhancement: 1 }), {
    level: 2,
    eligible: false,
    webgl2: false,
    supported: false,
  });
  assert.deepEqual(getSuperResolutionSupport(null), {
    level: 2,
    eligible: false,
    webgl2: false,
    supported: false,
  });
  assert.deepEqual(getSuperResolutionSupport({ webgl2: true, softwareRenderer: true }), {
    level: 2,
    eligible: false,
    webgl2: true,
    supported: false,
  });

  assert.equal(normalizeSuperResolutionEnabled(true), true);
  assert.equal(normalizeSuperResolutionEnabled(false), false);
  assert.equal(normalizeSuperResolutionEnabled("true"), false);
  assert.equal(normalizeSuperResolutionEnabled(1), false);
  assert.equal(normalizeSuperResolutionEnabled(undefined), false);
});

test("default blur kernel matches a symmetric 3-tap Gaussian and sums to 1", () => {
  assert.equal(SUPER_RESOLUTION_DEFAULTS.blurKernelSize, 3);
  assert.equal(SUPER_RESOLUTION_DEFAULTS.sigma, 1.2);
  assert.equal(SUPER_RESOLUTION_DEFAULTS.sharpenFactor, 1.0);
  assert.equal(SUPER_RESOLUTION_DEFAULTS.stride, 1);
  assert.ok(Math.abs(SUPER_RESOLUTION_DEFAULTS.threshold - 1 / 255) < 1e-12);

  const kernel = computeBlurKernel();
  assert.ok(kernel instanceof Float32Array);
  assert.equal(kernel.length, 3);
  assert.ok(Math.abs(kernel[0] - kernel[2]) < 1e-7);
  assert.ok(kernel[1] > kernel[0] && kernel[0] > 0);
  const total = kernel[0] + kernel[1] + kernel[2];
  assert.ok(Math.abs(total - 1) < 1e-6);

  const expected = [Math.exp(-1 / 2.88), 1, Math.exp(-1 / 2.88)];
  const expectedTotal = expected.reduce((sum, value) => sum + value, 0);
  for (let index = 0; index < expected.length; index += 1) {
    assert.ok(Math.abs(kernel[index] - expected[index] / expectedTotal) < 1e-6);
  }

  const seven = computeBlurKernel(7, 1.5);
  assert.equal(seven.length, 7);
  assert.ok(Math.abs(seven[0] - seven[6]) < 1e-7);
  assert.ok(Math.abs(seven.reduce((sum, value) => sum + value, 0) - 1) < 1e-6);
  assert.equal(computeBlurKernel(4).length, 5);
  assert.equal(computeBlurKernel(20).length, 9);
  const fallback = computeBlurKernel(3, -1);
  assert.ok(Math.abs(fallback.reduce((sum, value) => sum + value, 0) - 1) < 1e-6);
});

test("WebGL2 shaders stay self-contained and use the expected uniforms", () => {
  assert.match(SUPER_RESOLUTION_VERTEX_SHADER, /^#version 300 es/);
  assert.match(SUPER_RESOLUTION_VERTEX_SHADER, /in vec2 aPos/);
  assert.match(SUPER_RESOLUTION_VERTEX_SHADER, /gl_Position = vec4\(aPos, 0\.0, 1\.0\)/);
  assert.match(SUPER_RESOLUTION_FRAGMENT_SHADER, /^#version 300 es/);
  for (const token of [
    "uniform sampler2D uTexture;",
    "uniform vec2 uTexel;",
    "uniform float uStride;",
    "uniform vec3 uKernel;",
    "uniform float uSharpen;",
    "uniform float uThreshold;",
    "smoothstep",
    "clamp(",
  ]) {
    assert.ok(SUPER_RESOLUTION_FRAGMENT_SHADER.includes(token), `missing ${token}`);
  }
  assert.match(SUPER_RESOLUTION_FRAGMENT_SHADER, /vec2 stepUv = uTexel \* max\(1\.0, uStride\);/);
  assert.match(SUPER_RESOLUTION_FRAGMENT_SHADER, /center \* uKernel\.x \+ axial \* uKernel\.y \+ diagonal \* uKernel\.z/);
  assert.equal((SUPER_RESOLUTION_FRAGMENT_SHADER.match(/texture\(uTexture/g) || []).length, 9);
  assert.doesNotMatch(SUPER_RESOLUTION_FRAGMENT_SHADER, /uKernel\[/);
  assert.doesNotMatch(SUPER_RESOLUTION_FRAGMENT_SHADER, /https?:\/\//);
});

test("WebGL renderer detection distinguishes hardware and software renderers", () => {
  const hardware = "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)";
  assert.equal(isSoftwareWebGlRenderer(hardware), false);
  assert.equal(
    isSoftwareWebGlRenderer(
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver-5.0.0)",
    ),
    true,
  );
  assert.equal(isSoftwareWebGlRenderer("Microsoft Basic Render Driver"), true);
  assert.equal(isSoftwareWebGlRenderer("llvmpipe (LLVM 15.0.7, 256 bits)"), true);
  assert.equal(isSoftwareWebGlRenderer(""), false);
  assert.equal(isSoftwareWebGlRenderer(null), false);

  assert.equal(readWebGlRenderer(null), "");
  assert.equal(readWebGlRenderer({}), "");
  assert.equal(
    readWebGlRenderer({
      getExtension: (name) =>
        name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null,
      getParameter: (parameter) => (parameter === 0x9246 ? hardware : "WebKit WebGL"),
    }),
    hardware,
  );
  assert.equal(
    readWebGlRenderer({
      RENDERER: 0x1f01,
      getExtension: () => null,
      getParameter: (parameter) => (parameter === 0x1f01 ? "Fallback Renderer" : ""),
    }),
    "Fallback Renderer",
  );
});

function createClassList() {
  const values = new Set();
  return {
    add: (name) => values.add(name),
    remove: (name) => values.delete(name),
    contains: (name) => values.has(name),
  };
}

function createFakeEnhancerEnv() {
  const listeners = new Map();
  const calls = { drawArrays: 0, texImage2D: 0, deleted: 0, kernel: null, kernelCalls: 0, contextOptions: null };
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    FLOAT: 0x1406,
    TRIANGLE_STRIP: 0x0005,
    TEXTURE0: 0x84c0,
    createShader: () => ({ shader: true }),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => "",
    deleteShader: () => {
      calls.deleted += 1;
    },
    createProgram: () => ({ program: true }),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => "",
    deleteProgram: () => {
      calls.deleted += 1;
    },
    getAttribLocation: () => 0,
    createBuffer: () => ({ buffer: true }),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {
      calls.deleted += 1;
    },
    createTexture: () => ({ texture: true }),
    bindTexture: () => {},
    texParameteri: () => {},
    deleteTexture: () => {
      calls.deleted += 1;
    },
    pixelStorei: () => {},
    getUniformLocation: (_program, name) => ({ name }),
    useProgram: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    activeTexture: () => {},
    uniform1i: () => {},
    uniform2f: () => {},
    uniform1f: () => {},
    uniform3f: (_location, x, y, z) => {
      calls.kernel = [x, y, z];
      calls.kernelCalls += 1;
    },
    viewport: () => {},
    texImage2D: () => {
      calls.texImage2D += 1;
    },
    drawArrays: () => {
      calls.drawArrays += 1;
    },
    isContextLost: () => false,
  };
  const video = {
    videoWidth: 1920,
    videoHeight: 1080,
    readyState: 4,
    classList: createClassList(),
    frameCallback: null,
    cancelled: 0,
    requestVideoFrameCallback(callback) {
      this.frameCallback = callback;
      return 42;
    },
    cancelVideoFrameCallback(id) {
      if (id === 42) this.cancelled += 1;
      this.frameCallback = null;
    },
  };
  const canvas = {
    width: 0,
    height: 0,
    hidden: true,
    addEventListener(type, callback) {
      listeners.set(type, callback);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    getContext(kind, options) {
      calls.contextOptions = options || null;
      return kind === "webgl2" ? gl : null;
    },
  };
  return { gl, video, canvas, listeners, calls };
}

test("FrameEnhancer draws video frames, reveals the canvas, and cleans up on stop", () => {
  const { video, canvas, calls } = createFakeEnhancerEnv();
  const enhancer = new FrameEnhancer({ video, canvas });
  assert.equal(enhancer.start(), true);
  assert.equal(calls.contextOptions.failIfMajorPerformanceCaveat, true);
  assert.equal(calls.contextOptions.desynchronized, undefined);
  assert.equal(enhancer.frameCount, 1);
  assert.equal(canvas.width, 1920);
  assert.equal(canvas.height, 1080);
  assert.equal(canvas.hidden, false);
  assert.equal(calls.texImage2D, 1);
  assert.equal(calls.drawArrays, 1);
  assert.equal(calls.kernelCalls, 1);
  assert.equal(calls.kernel.length, 3);
  assert.ok(calls.kernel.every((value) => value > 0));
  assert.ok(calls.kernel[0] > calls.kernel[1] && calls.kernel[1] > calls.kernel[2]);
  const kernelSum = calls.kernel[0] + 4 * calls.kernel[1] + 4 * calls.kernel[2];
  assert.ok(Math.abs(kernelSum - 1) < 1e-6);
  assert.equal(typeof video.frameCallback, "function");

  video.frameCallback();
  assert.equal(calls.drawArrays, 2);
  assert.equal(enhancer.frameCount, 2);
  assert.equal(typeof video.frameCallback, "function");

  enhancer.stop();
  assert.equal(canvas.hidden, true);
  assert.equal(video.cancelled, 1);
  assert.equal(enhancer.running, false);
});

test("FrameEnhancer reports runtime failures once and falls back to raw video", () => {
  const { video, canvas, listeners } = createFakeEnhancerEnv();
  const errors = [];
  const enhancer = new FrameEnhancer({
    video,
    canvas,
    onError: (reason) => errors.push(reason),
  });
  assert.equal(enhancer.start(), true);
  assert.equal(listeners.has("webglcontextlost"), true);
  assert.equal(listeners.has("webglcontextrestored"), true);

  let prevented = false;
  listeners.get("webglcontextlost")({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.deepEqual(errors, ["WebGL2 上下文丢失"]);
  assert.equal(canvas.hidden, true);
  assert.equal(enhancer.running, false);

  // A second loss before restarting does not invoke the callback again.
  enhancer._onContextLost({ preventDefault() {} });
  assert.equal(errors.length, 1);

  listeners.get("webglcontextrestored")();
  assert.equal(enhancer.start(), true);
  assert.equal(canvas.hidden, false);
  enhancer.destroy();
  assert.equal(listeners.has("webglcontextlost"), false);
});

test("FrameEnhancer returns false with a safe error when WebGL2 is unavailable", () => {
  const video = {
    videoWidth: 640,
    videoHeight: 360,
    readyState: 4,
    classList: createClassList(),
  };
  const canvas = {
    hidden: true,
    getContext: () => null,
  };
  const enhancer = new FrameEnhancer({ video, canvas });
  assert.equal(enhancer.start(), false);
  assert.match(enhancer.lastError, /WebGL2 不可用/);
  assert.equal(enhancer.running, false);
  assert.equal(canvas.hidden, true);
});

test("FrameEnhancer refuses software WebGL renderers", () => {
  const { gl, video, canvas } = createFakeEnhancerEnv();
  gl.getExtension = (name) =>
    name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null;
  gl.getParameter = (parameter) =>
    parameter === 0x9246
      ? "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"
      : "WebKit WebGL";
  const enhancer = new FrameEnhancer({ video, canvas });
  assert.equal(enhancer.start(), false);
  assert.match(enhancer.lastError, /软件渲染/);
  assert.equal(enhancer.running, false);
  assert.equal(canvas.hidden, true);
});
