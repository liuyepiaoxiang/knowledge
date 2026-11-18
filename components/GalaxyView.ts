/* 星系视图 (v0.13): 232 万节点的 GPU 粒子 + 信息层。
 * 性能原则不变: 主粒子仍是一次 drawArrays, 逐帧 JS 只有矩阵与 17 个标签投影。
 * 信息层:
 *  - 颜色模式 [域色|年代渐变] — 年代=知识何时长出来(远古深蓝→现代亮青)
 *  - 年代尺 — 拖动 = 只亮出到该年为止出生的节点(策展层逐年被点亮; 纹理雾恒显)
 *  - 17 个域标签悬浮各自扇区(每帧投影定位)
 *  - 点击拾取 → 拉取该节点邻域桶 → 邻居连边(3D 线) + 高亮 — 星系里长出局部结构
 * 数据: galaxy.bin(12B: xyz int16@0 | born uint16@6 | rgb uint8@8) +
 *       galaxy_meta.json(域锚点) + galaxy_pick.{json,bin} + idx/tex_NN 桶
 */
import { S } from "../lib/state";
import { viewBuilders } from "../lib/router";
import { select } from "./ConceptPanel";
import { ensureIdx } from "../lib/merge";
import { loadTextureBucket } from "../lib/loader";

const VS = `
attribute vec3 aPos;
attribute float aBorn;
attribute vec3 aCol;
uniform mat4 uMVP;
uniform float uSize;
uniform float uYearMax;
uniform float uMode;
varying vec3 vCol;
varying float vFade;
void main() {
  vec4 p = vec4(aPos, 1.0);
  float hide = (aBorn < 65534.5 && aBorn > uYearMax) ? 1.0 : 0.0;
  p.w += hide * 9.0;
  gl_Position = uMVP * p;
  float d = max(gl_Position.w, 1.0);
  gl_PointSize = clamp(uSize * 4200.0 / d, 1.0, 7.0) * (1.0 - hide);
  if (uMode > 0.5) {
    float t = clamp(aBorn / 10226.0, 0.0, 1.0);
    if (aBorn > 65534.5) {
      vCol = vec3(0.16, 0.20, 0.30);
    } else {
      vec3 c0 = vec3(0.10, 0.16, 0.42), c1 = vec3(0.72, 0.58, 0.30), c2 = vec3(0.55, 0.95, 1.0);
      vCol = t < 0.62 ? mix(c0, c1, t / 0.62) : mix(c1, c2, (t - 0.62) / 0.38);
    }
  } else {
    vCol = aCol;
  }
  vFade = 1.0 - hide;
}`;
const FS = `
precision mediump float;
varying vec3 vCol;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = 1.0 - smoothstep(0.28, 0.5, length(c));
  gl_FragColor = vec4(vCol * 0.85, a * 0.85 * vFade);
}`;
const VS_LINE = `
attribute vec3 aPos;
uniform mat4 uMVP;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); }`;
const FS_LINE = `
precision mediump float;
uniform vec4 uCol;
void main() { gl_FragColor = uCol; }`;

/* ---- 最小 mat4 ---- */
function persp(fov: number, asp: number, n: number, f: number): Float32Array {
  const t = 1 / Math.tan(fov / 2);
  return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
}
function lookAt(ex: number, ey: number, ez: number): Float32Array {
  let zx = ex, zy = ey, zz = ez;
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
function invert(m: Float32Array): Float32Array | null {
  const a = m, o = new Float32Array(16);
  o[0]=a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  o[4]=-a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  o[8]=a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  o[12]=-a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  o[1]=-a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  o[5]=a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  o[9]=-a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  o[13]=a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  o[2]=a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  o[6]=-a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  o[10]=a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  o[14]=-a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  o[3]=-a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  o[7]=a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  o[11]=-a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  o[15]=a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  let det = a[0] * o[0] + a[1] * o[4] + a[2] * o[8] + a[3] * o[12];
  if (!det) return null;
  det = 1 / det;
  for (let i = 0; i < 16; i++) o[i] *= det;
  return o;
}

type GCanvas = HTMLCanvasElement & { _gl?: WebGLRenderingContext; _lineProg?: WebGLProgram; _mainVBO?: WebGLBuffer };
interface DomAnchor { dom: string; zh: string; n: number; x: number; y: number; z: number }

let inited = false, dataReady = false;
let N = 0, pickN = 0;
let pickIds: string[] = [];
let pickPos: Float32Array = new Float32Array(0);
let idToPick = new Map<string, number>();
let idToBucket: Map<string, number> | null = null;
let anchors: DomAnchor[] = [];
const cam = { yaw: 0.6, pitch: 0.42, dist: 15000 };
let fps = 0, lastT = 0;
let mode = 1;
let yearOff = 10026;
let curVP = new Float32Array(16);
let lineVBO: WebGLBuffer | null = null, lineCount = 0;
let hiVBO: WebGLBuffer | null = null, hiCount = 0;

async function ensureData() {
  if (dataReady) return;
  const [bin, pickBin, pickJson, metaJson] = await Promise.all([
    fetch("/data/galaxy.bin").then(r => r.arrayBuffer()),
    fetch("/data/galaxy_pick.bin").then(r => r.arrayBuffer()),
    fetch("/data/galaxy_pick.json").then(r => r.json() as Promise<string[]>),
    fetch("/data/galaxy_meta.json").then(r => r.json() as Promise<DomAnchor[]>),
  ]);
  N = bin.byteLength / 12;
  pickPos = new Float32Array(pickBin);
  pickIds = pickJson;
  idToPick = new Map(pickIds.map((id, i) => [id, i]));
  anchors = metaJson;
  pickN = pickIds.length;
  const wrap = document.getElementById("gxLabels");
  if (wrap && !wrap.childElementCount) {
    for (const a of anchors) {
      const el = document.createElement("div");
      el.className = "gx-dom";
      el.dataset.dom = a.dom;
      el.innerHTML = a.zh + "<small>" + a.n.toLocaleString() + "</small>";
      wrap.appendChild(el);
    }
  }
  const cv = document.getElementById("gxCv") as GCanvas;
  const gl = cv._gl!;
  const vbo = gl.createBuffer()!;
  cv._mainVBO = vbo;
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, bin, gl.STATIC_DRAW);
  const prog = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
  const aPos = gl.getAttribLocation(prog, "aPos");
  const aBorn = gl.getAttribLocation(prog, "aBorn");
  const aCol = gl.getAttribLocation(prog, "aCol");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.SHORT, false, 12, 0);
  gl.enableVertexAttribArray(aBorn);
  gl.vertexAttribPointer(aBorn, 1, gl.UNSIGNED_SHORT, false, 12, 6);
  gl.enableVertexAttribArray(aCol);
  gl.vertexAttribPointer(aCol, 3, gl.UNSIGNED_BYTE, true, 12, 8);
  dataReady = true;
}

function camPos(): [number, number, number] {
  const cp = Math.cos(cam.pitch);
  return [cam.dist * cp * Math.sin(cam.yaw), cam.dist * Math.sin(cam.pitch), cam.dist * cp * Math.cos(cam.yaw)];
}

function projectLabels() {
  const wrap = document.getElementById("gxLabels");
  if (!wrap || !dataReady) return;
  const cv = document.getElementById("gxCv") as GCanvas;
  const w = cv.width, h = cv.height;
  for (const a of anchors) {
    const el = wrap.querySelector<HTMLElement>('[data-dom="' + a.dom + '"]');
    if (!el) continue;
    const cx = curVP[0] * a.x + curVP[4] * a.y + curVP[8] * a.z + curVP[12];
    const cy = curVP[1] * a.x + curVP[5] * a.y + curVP[9] * a.z + curVP[13];
    const cw = curVP[3] * a.x + curVP[7] * a.y + curVP[11] * a.z + curVP[15];
    if (cw <= 0) { el.style.display = "none"; continue; }
    /* 屏内钳制: 方向保真(指向该域扇区), 永不整组消失 */
    const sx = Math.max(50, Math.min(w - 50, (cx / cw * 0.5 + 0.5) * w));
    const sy = Math.max(24, Math.min(h - 24, (0.5 - cy / cw * 0.5) * h));
    el.style.display = "block";
    el.style.transform = "translate(-50%,-50%) translate(" + sx.toFixed(0) + "px," + sy.toFixed(0) + "px)";
  }
}

function draw(cv: GCanvas) {
  const gl = cv._gl!;
  const w = cv.clientWidth || 1280, h = cv.clientHeight || 720;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
  gl.clearColor(0.028, 0.04, 0.075, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  if (dataReady) {
    const [ex, ey, ez] = camPos();
    const mvp = mul(persp(0.9, w / h, 50, 90000), lookAt(ex, ey, ez));
    curVP.set(mvp);
    const prog = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
    gl.useProgram(prog);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uMVP"), false, mvp);
    gl.uniform1f(gl.getUniformLocation(prog, "uSize"), 1.35);
    gl.uniform1f(gl.getUniformLocation(prog, "uYearMax"), yearOff);
    gl.uniform1f(gl.getUniformLocation(prog, "uMode"), mode);
    gl.drawArrays(gl.POINTS, 0, N);
    if (lineVBO && lineCount) {
      const lp = cv._lineProg!;
      gl.useProgram(lp);
      gl.uniformMatrix4fv(gl.getUniformLocation(lp, "uMVP"), false, mvp);
      gl.uniform4f(gl.getUniformLocation(lp, "uCol"), 0.85, 0.70, 0.42, 0.5);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineVBO);
      const la = gl.getAttribLocation(lp, "aPos");
      gl.enableVertexAttribArray(la);
      gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, lineCount);
    }
    if (hiVBO && hiCount) {
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, hiVBO);
      const aPos = gl.getAttribLocation(prog, "aPos");
      const aBorn = gl.getAttribLocation(prog, "aBorn");
      const aCol = gl.getAttribLocation(prog, "aCol");
      gl.disableVertexAttribArray(aBorn);
      gl.disableVertexAttribArray(aCol);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);
      gl.uniform1f(gl.getUniformLocation(prog, "uYearMax"), 65536);
      gl.uniform1f(gl.getUniformLocation(prog, "uMode"), 0);
      gl.uniform1f(gl.getUniformLocation(prog, "uSize"), 4.2);
      gl.drawArrays(gl.POINTS, 0, hiCount);
      const mainVBO = cv._mainVBO;
      if (mainVBO) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mainVBO);
        gl.vertexAttribPointer(aPos, 3, gl.SHORT, false, 12, 0);
        gl.vertexAttribPointer(aBorn, 1, gl.UNSIGNED_SHORT, false, 12, 6);
        gl.vertexAttribPointer(aCol, 3, gl.UNSIGNED_BYTE, true, 12, 8);
        gl.enableVertexAttribArray(aBorn);
        gl.enableVertexAttribArray(aCol);
      }
    }
    const now = performance.now();
    if (lastT) fps = fps ? fps * 0.9 + (1000 / (now - lastT)) * 0.1 : 60;
    lastT = now;
    const year = Math.round(yearOff - 8000);
    const hud = document.getElementById("gxHud");
    if (hud) hud.textContent =
      `${N.toLocaleString()} 节点 · ${mode === 1 ? "年代渐变" : "域色"} · ${year >= 2026 ? "全部年代" : (year < 0 ? "前" + (-year) : year) + " 年"} · FPS ${fps.toFixed(0)} · 拖动旋转 · 滚轮缩放 · 点击节点展开邻域`;
    const dbg = window as unknown as Record<string, unknown>;
    dbg.__GALAXY__ = { fps: Math.round(fps), drawn: N, pickN, mode, year, lines: lineCount, hi: hiCount, ready: true };
  }
  projectLabels();
}

function frame() {
  const cv = document.getElementById("gxCv") as GCanvas | null;
  if (!cv) { setTimeout(frame, 200); return; }
  if (S.view === "galaxy") draw(cv);
  setTimeout(frame, 16);
}

async function expandNeighborhood(id: string) {
  const gl = (document.getElementById("gxCv") as GCanvas)._gl!;
  if (!idToBucket) {
    const idx = await ensureIdx();
    idToBucket = new Map(idx.map(r => [r[1] as string, r[3] as number]));
  }
  const b = idToBucket.get(id);
  if (b == null) return;
  const bk = await loadTextureBucket(b);
  const lines: number[] = [], hi: number[] = [];
  const posOf = (nid: string): [number, number, number] | null => {
    const pi = idToPick.get(nid);
    if (pi == null) return null;
    return [pickPos[pi * 3], pickPos[pi * 3 + 1], pickPos[pi * 3 + 2]];
  };
  if (!posOf(id)) return;
  for (const e of bk.e) {
    if (e[0] !== id && e[1] !== id) continue;
    const p1 = posOf(e[0]), p2 = posOf(e[1]);
    if (!p1 || !p2) continue;
    lines.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  }
  for (const nid in bk.n) {
    const p = posOf(nid);
    if (p) hi.push(p[0], p[1], p[2]);
  }
  if (lines.length) {
    if (!lineVBO) lineVBO = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, lineVBO);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.DYNAMIC_DRAW);
    lineCount = lines.length / 3;
  } else lineCount = 0;
  if (hi.length) {
    if (!hiVBO) hiVBO = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, hiVBO);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(hi), gl.DYNAMIC_DRAW);
    hiCount = hi.length / 3;
  } else hiCount = 0;
}

function invPick(nx: number, ny: number) {
  const inv = invert(curVP);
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
    const off = Math.hypot(px - dx * t, py - dy * t, pz - dz * t);
    if (off < 90 * Math.max(1, t / 9000) && t < bestT) { bestT = t; best = i; }
  }
  if (best >= 0) {
    const id = pickIds[best];
    select(id);
    expandNeighborhood(id);
  } else { lineCount = 0; hiCount = 0; }
}

async function buildGalaxy() {
  const cv = document.getElementById("gxCv") as GCanvas;
  if (!cv._gl) {
    const gl = cv.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) { document.getElementById("gxHud")!.textContent = "此环境不支持 WebGL"; return; }
    cv._gl = gl;
    const mk = (src: string, ty: number) => { const sh = gl.createShader(ty)!; gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, mk(VS, gl.VERTEX_SHADER));
    gl.attachShader(prog, mk(FS, gl.FRAGMENT_SHADER));
    gl.linkProgram(prog); gl.useProgram(prog);
    const lineProg = gl.createProgram()!;
    gl.attachShader(lineProg, mk(VS_LINE, gl.VERTEX_SHADER));
    gl.attachShader(lineProg, mk(FS_LINE, gl.FRAGMENT_SHADER));
    gl.linkProgram(lineProg);
    cv._lineProg = lineProg;
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  }
  document.getElementById("gxHud")!.textContent = "正在载入 232 万粒子 (27MB)…";
  try { await ensureData(); } catch { document.getElementById("gxHud")!.textContent = "粒子包载入失败"; return; }
  if (!inited) {
    inited = true;
    let drag = false, moved = 0, lx = 0, ly = 0;
    cv.addEventListener("pointerdown", e => { drag = true; moved = 0; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener("pointermove", e => {
      if (!drag) return;
      moved += Math.abs(e.clientX - lx) + Math.abs(e.clientY - ly);
      cam.yaw += (e.clientX - lx) * 0.005;
      cam.pitch = Math.max(0.03, Math.min(1.45, cam.pitch + (e.clientY - ly) * 0.004));
      lx = e.clientX; ly = e.clientY;
    });
    cv.addEventListener("pointerup", () => { drag = false; });
    cv.addEventListener("wheel", e => {
      e.preventDefault();
      cam.dist = Math.max(1200, Math.min(60000, cam.dist * (e.deltaY > 0 ? 1.12 : 0.89)));
    }, { passive: false });
    cv.addEventListener("click", e => {
      if (!dataReady || moved > 6) return;
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = (e.clientX - r.left) / r.width * 2 - 1;
      const ny = -((e.clientY - r.top) / r.height * 2 - 1);
      invPick(nx, ny);
    });
    const modeBtn = document.getElementById("gxMode");
    if (modeBtn) modeBtn.onclick = () => {
      mode = mode === 0 ? 1 : 0;
      modeBtn.textContent = mode === 1 ? "配色: 年代 ▾" : "配色: 学科域 ▾";
    };
    const yr = document.getElementById("gxYear") as HTMLInputElement | null;
    if (yr) yr.addEventListener("input", () => {
      yearOff = Math.round((+yr.value / 1000) * 10026);
    });
  }
  setTimeout(frame, 16);
}

export function initGalaxy() {
  viewBuilders.galaxy = () => { buildGalaxy(); };
}
