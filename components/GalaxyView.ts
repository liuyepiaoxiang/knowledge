/* 星系视图 (v0.12): 全部 232 万节点的 GPU 粒子渲染。
 * 零依赖原生 WebGL: 1 次 drawArrays(POINTS, 0, 2.32M), 静态显存缓冲,
 * 逐帧 JS 工作量 = 一次矩阵乘法(相机), 与节点数无关 —— 这是它不卡的原理。
 * 数据: galaxy.bin(int16 xyz + rgb, 9B/节点, 离线烘焙) + galaxy_pick.{json,bin}
 * 交互: 拖动旋转 / 滚轮缩放 / 点击拾取开概念卡 / FPS 与计数 HUD。
 */
import { S } from "../lib/state";
import { viewBuilders } from "../lib/router";
import { select } from "./ConceptPanel";

const VS = `
attribute vec3 aPos;      /* int16, normalized=false → 真实整数值 */
attribute vec3 aCol;      /* uint8 */
uniform mat4 uMVP;
uniform float uSize;
varying vec3 vCol;
void main() {
  gl_Position = uMVP * vec4(aPos, 1.0);
  float d = max(gl_Position.w, 1.0);
  gl_PointSize = clamp(uSize * 4200.0 / d, 1.0, 7.0);
  vCol = aCol;
}`;
const FS = `
precision mediump float;
varying vec3 vCol;
void main() {
  /* 圆点软边: 距中心衰减 */
  vec2 c = gl_PointCoord - 0.5;
  float a = 1.0 - smoothstep(0.28, 0.5, length(c));
  gl_FragColor = vec4(vCol * 0.85, a * 0.85);
}`;

/* ---- 最小 mat4 ---- */
function persp(fov: number, asp: number, n: number, f: number): Float32Array {
  const t = 1 / Math.tan(fov / 2);
  return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
}
function lookAt(ex: number, ey: number, ez: number, tx = 0, ty = 0, tz = 0): Float32Array {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz;
  const zl = Math.hypot(zx, zy, zz); zx /= zl; zy /= zl; zz /= zl;
  /* up=(0,1,0): right=normalize(cross(up,z))=(zz,0,-zx) */
  let xx = zz, xy = 0, xz = -zx;
  const xl = Math.hypot(xx, xy, xz) || 1; xx /= xl; xz /= xl;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * ex + xy * ey + xz * ez), -(yx * ex + yy * ey + yz * ez), -(zx * ex + zy * ey + zz * ez), 1]);
}
function mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

type GCanvas = HTMLCanvasElement & { _gl?: WebGLRenderingContext };
let inited = false, dataReady = false;
let N = 0, pickN = 0;
let pickIds: string[] = [];
let pickPos: Float32Array = new Float32Array(0);
const cam = { yaw: 0.6, pitch: 0.42, dist: 15000, vt: 0 };
let fps = 0, drawn = 0;

async function ensureData() {
  if (dataReady) return;
  const [bin, pickBin, pickJson] = await Promise.all([
    fetch("/data/galaxy.bin").then(r => r.arrayBuffer()),
    fetch("/data/galaxy_pick.bin").then(r => r.arrayBuffer()),
    fetch("/data/galaxy_pick.json").then(r => r.json() as Promise<string[]>),
  ]);
  N = bin.byteLength / 12;   /* 12B 对齐记录 */
  pickPos = new Float32Array(pickBin);
  pickIds = pickJson;
  pickN = pickIds.length;
  const cv = document.getElementById("gxCv") as GCanvas;
  const gl = cv._gl!;
  const vbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, bin, gl.STATIC_DRAW);
  const stride = 12;
  const aPos = gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM!) as WebGLProgram, "aPos");
  const aCol = gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM!) as WebGLProgram, "aCol");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.SHORT, false, stride, 0);
  gl.enableVertexAttribArray(aCol);
  gl.vertexAttribPointer(aCol, 3, gl.UNSIGNED_BYTE, true, stride, 6);
  dataReady = true;
}

function camPos(): [number, number, number] {
  const cp = Math.cos(cam.pitch);
  return [cam.dist * cp * Math.sin(cam.yaw), cam.dist * Math.sin(cam.pitch), cam.dist * cp * Math.cos(cam.yaw)];
}

function frame() {
  const cv = document.getElementById("gxCv") as GCanvas | null;
  if (!cv) { setTimeout(frame, 200); return; }
  const t0 = performance.now();
  if (S.view === "galaxy") draw(cv);
  /* setTimeout 而非 rAF: IAB 后台/隐藏面板 rAF 被节流为 0, 帧循环会静默死亡;
   * 逐帧成本 = 一次 4x4 矩阵乘 + 一次 drawArrays(全部 GPU), setTimeout 足够 */
  setTimeout(frame, 16);
}

let lastFrameT = 0;
function draw(cv: GCanvas) {
  const gl = cv._gl!;
  /* 隐藏面板里 clientWidth 可能为 0 → 兜底 1280x720, 显示后按真实尺寸自动恢复 */
  const w = cv.clientWidth || 1280, h = cv.clientHeight || 720;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
  gl.clearColor(0.028, 0.04, 0.075, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (!dataReady) return;
  const [ex, ey, ez] = camPos();
  const mvp = mul(persp(0.9, w / h, 50, 90000), lookAt(ex, ey, ez));
  const prog = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uMVP"), false, mvp);
  gl.uniform1f(gl.getUniformLocation(prog, "uSize"), 1.35);
  gl.drawArrays(gl.POINTS, 0, N);
  drawn = N;
  /* FPS 按帧间隔算(含 setTimeout 16ms), 不按绘制耗时 */
  const now = performance.now();
  if (lastFrameT) fps = fps ? fps * 0.9 + (1000 / (now - lastFrameT)) * 0.1 : 60;
  lastFrameT = now;
  const hud = document.getElementById("gxHud");
  if (hud) hud.textContent = `232 万节点 GPU 粒子 · ${drawn.toLocaleString()} 绘制 · FPS ${fps.toFixed(0)} · 拖动旋转 · 滚轮缩放 · 点击节点开卡`;
  const dbg = window as unknown as Record<string, unknown>;
  dbg.__GALAXY__ = { fps: Math.round(fps), drawn, pickN, ready: true };
}

async function buildGalaxy() {
  const cv = document.getElementById("gxCv") as GCanvas;
  if (!cv._gl) {
    const gl = cv.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) { document.getElementById("gxHud")!.textContent = "此环境不支持 WebGL"; return; }
    cv._gl = gl;
    const vs = gl.createShader(gl.VERTEX_SHADER)!; gl.shaderSource(vs, VS); gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!; gl.shaderSource(fs, FS); gl.compileShader(fs);
    const prog = gl.createProgram()!; gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);          /* 加色混合: 星云感, 且无深度排序需求 */
  }
  document.getElementById("gxHud")!.textContent = "正在载入 232 万粒子 (20MB)…";
  try { await ensureData(); } catch { document.getElementById("gxHud")!.textContent = "粒子包载入失败"; return; }
  if (!inited) {
    inited = true;
    let drag = false, lx = 0, ly = 0;
    cv.addEventListener("pointerdown", e => { drag = true; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", e => {
      if (!drag) return;
      cam.yaw += (e.clientX - lx) * 0.005;
      cam.pitch = Math.max(0.03, Math.min(1.45, cam.pitch + (e.clientY - ly) * 0.004));
      lx = e.clientX; ly = e.clientY;
    });
    cv.addEventListener("pointerup", () => { drag = false; });
    cv.addEventListener("wheel", e => {
      e.preventDefault();
      cam.dist = Math.max(1200, Math.min(60000, cam.dist * (e.deltaY > 0 ? 1.12 : 0.89)));
    }, { passive: false });
    /* 点击拾取: 相机射线与可拾取子集(23万) CPU 求交, 仅点击时执行一次 */
    cv.addEventListener("click", e => {
      if (!dataReady) return;
      const r = cv.getBoundingClientRect();
      const nx = (e.clientX - r.left) / r.width * 2 - 1;
      const ny = -((e.clientY - r.top) / r.height * 2 - 1);
      const [ex, ey, ez] = camPos();
      const w = cv.clientWidth, h = cv.clientHeight;
      const P = persp(0.9, w / h, 50, 90000);
      const Vm = lookAt(ex, ey, ez);
      const VP = mul(P, Vm);
      invPick(VP, nx, ny, ex, ey, ez);
    });
  }
  setTimeout(frame, 16);   /* 启动也用 setTimeout: rAF 在节流面板中首帧即永久搁浅 */
}

/** VP 逆 + 射线最近邻(阈值内取角度最小者) */
function invPick(VP: Float32Array, nx: number, ny: number, ex: number, ey: number, ez: number) {
  /* 求剪裁逆: 直接解 VP*[x,y,z,1]^T = [nx*W, ny*W, z', W] 取 W=1 仿射近似不够准,
   * 用标准 unproject 两次(far/near)构造射线 */
  const inv = invert(VP);
  if (!inv) return;
  const un = (x: number, y: number, z: number): [number, number, number] => {
    const w = inv[3] * x + inv[7] * y + inv[11] * z + inv[15];
    return [(inv[0] * x + inv[4] * y + inv[8] * z + inv[12]) / w,
            (inv[1] * x + inv[5] * y + inv[9] * z + inv[13]) / w,
            (inv[2] * x + inv[6] * y + inv[10] * z + inv[14]) / w];
  };
  const p0 = un(nx, ny, -1), p1 = un(nx, ny, 1);
  let dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
  let best = -1, bestT = 1e18;
  for (let i = 0; i < pickN; i++) {
    const px = pickPos[i * 3] - p0[0], py = pickPos[i * 3 + 1] - p0[1], pz = pickPos[i * 3 + 2] - p0[2];
    const t = px * dx + py * dy + pz * dz;
    if (t < 40 || t > 40000) continue;
    const ox = px - dx * t, oy = py - dy * t, oz = pz - dz * t;
    const off = Math.hypot(ox, oy, oz);
    if (off < 90 * Math.max(1, t / 9000) && t < bestT) { bestT = t; best = i; }
  }
  if (best >= 0) select(pickIds[best]);   /* cnt_ 未载入时 select 自动拉桶展开 */
}

function invert(m: Float32Array): Float32Array | null {
  const a = m, o = new Float32Array(16);
  o[0] = a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  o[4] = -a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  o[8] = a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  o[12] = -a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  o[1] = -a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  o[5] = a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  o[9] = -a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  o[13] = a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  o[2] = a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  o[6] = -a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  o[10] = a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  o[14] = -a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  o[3] = -a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  o[7] = a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  o[11] = -a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  o[15] = a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  let det = a[0]*o[0]+a[1]*o[4]+a[2]*o[8]+a[3]*o[12];
  if (!det) return null;
  det = 1 / det;
  for (let i = 0; i < 16; i++) o[i] *= det;
  return o;
}

export function initGalaxy() {
  viewBuilders.galaxy = () => { buildGalaxy(); };
}
