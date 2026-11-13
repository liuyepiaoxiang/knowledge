/* 生命之树视图 (v0.11): 把知识生长画成一棵横卧的树。
 * 时间从左到右(分段非线性, 与时间轴同锚点), 17 条域分支;
 * 实线嫩枝 = 从父长出, 金色虚线 = 跨域嫁接(交叉生长),
 * 亮圈叶尖 = 无后代的边界。全局年代尺拖动 = 看树逐年生长。
 * 数据: public/data/tree.json (scripts/build_tree.py)。
 */
import { S } from "../lib/state";
import type { TreeNode, TreeData } from "../lib/types";
import { TYPES } from "../lib/theme";
import { select } from "./ConceptPanel";
import { viewBuilders } from "../lib/router";
import { loadTree } from "../lib/loader";
import { mulberry32, nebulaTint } from "../lib/render";

const ANCHORS = [[-8000, 60], [-4000, 300], [-2000, 540], [-500, 820], [0, 950], [500, 1110], [1000, 1290], [1500, 1570], [1700, 1950], [1800, 2240], [1850, 2420], [1900, 2650], [1950, 2960], [2000, 3290], [2026, 4260]];
function xFor(year: number): number {
  const cy = Math.max(year, -8000);
  for (let i = 1; i < ANCHORS.length; i++) {
    if (cy <= ANCHORS[i][0]) {
      const [y0, x0] = ANCHORS[i - 1], [y1, x1] = ANCHORS[i];
      return x0 + (x1 - x0) * (cy - y0) / (y1 - y0);
    }
  }
  return ANCHORS[ANCHORS.length - 1][1];
}

type TvCanvas = HTMLCanvasElement & { _dpr?: number };
let built = false, queued = false;
let data: TreeData | null = null;
let pos: Map<string, { x: number; y: number }> = new Map();
let byIdT: Map<string, TreeNode> = new Map();
let laneOf: Map<string, number> = new Map();
const LANE_H = 104, PAD_T = 58;
let CW = 4260, CH = 0;
let stars: HTMLCanvasElement | null = null;
let hoverId: string | null = null;

function ensureStars(): HTMLCanvasElement {
  if (stars && stars.width === CW && stars.height === CH) return stars;
  stars = document.createElement("canvas");
  stars.width = CW; stars.height = CH;
  const c = stars.getContext("2d")!;
  const rnd = mulberry32(421977);
  const n = Math.round(CW * CH / 2600);
  for (let i = 0; i < n; i++) {
    const x = rnd() * CW, y = rnd() * CH, r = 0.3 + rnd() * 0.7, roll = rnd();
    c.fillStyle = `rgba(${roll > 0.86 ? "232,217,176" : roll > 0.76 ? "159,192,255" : "205,216,230"},${(0.05 + rnd() * 0.24).toFixed(2)})`;
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
  }
  return stars;
}

function layout() {
  if (!data) return;
  CH = data.domains.length * LANE_H + PAD_T + 30;
  data.domains.forEach((d, i) => laneOf.set(d.id, i));
  byIdT = new Map(data.nodes.map(n => [n.id, n]));
  pos = new Map();
  /* 域内槽位: 按年排序后蛇形分 4 个子行, 稳定不闪 */
  const lanes: Record<string, TreeNode[]> = {};
  for (const n of data.nodes) {
    if (n.t === "Domain") continue;
    (lanes[n.dom] = lanes[n.dom] || []).push(n);
  }
  for (const dom in lanes) {
    const arr = lanes[dom].sort((a, b) => (a.y ?? 9999) - (b.y ?? 9999));
    arr.forEach((n, i) => {
      const lane = laneOf.get(dom) ?? 0;
      const sub = i % 4;
      const x = xFor(n.y ?? (byIdT.get(n.p ?? "")?.y ?? 1950) + 3);
      const y = PAD_T + lane * LANE_H + 16 + sub * 20;
      pos.set(n.id, { x, y });
    });
  }
  /* 域根(分支起点标签锚) */
  for (const d of data.domains) {
    const first = (lanes[d.id] || []).filter(n => n.y != null)[0];
    const x = first ? xFor(first.y!) - 26 : 70;
    const y = PAD_T + (laneOf.get(d.id) ?? 0) * LANE_H + 4;
    if (!pos.has(d.id) || byIdT.get(d.id)?.t === "Domain") pos.set(d.id, { x: Math.max(50, x), y });
  }
}

function drawTree() {
  const cv = document.getElementById("treeCv") as TvCanvas | null;
  if (!cv || !data) return;
  const ctx = cv.getContext("2d")!;
  const DPR = cv._dpr || 1;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = "#0b111c"; ctx.fillRect(0, 0, CW, CH);
  ctx.drawImage(ensureStars(), 0, 0);
  const year = S.year;

  /* 年代经线 */
  ctx.strokeStyle = "rgba(96,132,184,0.10)"; ctx.lineWidth = 1;
  for (const y of [-8000, -4000, -2000, -500, 0, 500, 1000, 1500, 1700, 1800, 1900, 1950, 2000, 2026]) {
    const x = xFor(y);
    ctx.beginPath(); ctx.moveTo(x, PAD_T - 22); ctx.lineTo(x, CH - 8); ctx.stroke();
    ctx.fillStyle = "rgba(140,164,196,0.55)"; ctx.font = "10px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(y < 0 ? "前" + (-y) : String(y), x, PAD_T - 28);
  }

  /* 域分支主干: 从域内首节点年到 2026, 渐细 */
  for (const d of data.domains) {
    const lane = laneOf.get(d.id) ?? 0;
    const y0 = PAD_T + lane * LANE_H + 52;
    const members = data.nodes.filter(n => n.dom === d.id && n.t !== "Domain" && n.y != null && n.y <= year);
    const startX = members.length ? xFor(Math.min(...members.map(n => n.y!))) - 20 : xFor(2026);
    const endX = xFor(Math.min(year, 2026));
    if (endX <= startX) continue;
    const tint = nebulaTint(d.id);
    const g = ctx.createLinearGradient(startX, 0, endX, 0);
    g.addColorStop(0, `rgba(${tint},0.10)`);
    g.addColorStop(1, `rgba(${tint},0.45)`);
    ctx.strokeStyle = g; ctx.lineWidth = 5; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(startX, y0); ctx.lineTo(endX, y0); ctx.stroke();
    /* 分支渐细的末梢 */
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = `rgba(${tint},0.3)`;
    ctx.beginPath(); ctx.moveTo(endX, y0); ctx.lineTo(endX + 46, y0); ctx.stroke();
    /* 域名标签 */
    ctx.fillStyle = tint; ctx.font = "12px var(--serif), serif"; ctx.textAlign = "left";
    ctx.fillText(d.zh, Math.max(46, startX - 130), y0 + 4);
  }

  /* 可见节点集合(生长过滤) */
  const vis = new Set<string>();
  for (const n of data.nodes) if (n.y != null && n.y <= year) vis.add(n.id);

  /* 生长嫩枝: 父 → 子 实线曲线(子域色) */
  for (const n of data.nodes) {
    if (n.t === "Domain" || !n.p || !vis.has(n.id)) continue;
    const P = pos.get(n.p), C = pos.get(n.id);
    if (!P || !C) continue;
    const px = vis.has(n.p) ? P.x : C.x - 26;
    ctx.strokeStyle = `rgba(${nebulaTint(n.dom)},0.34)`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(px, P.y);
    ctx.bezierCurveTo((px + C.x) / 2, P.y, (px + C.x) / 2, C.y, C.x, C.y);
    ctx.stroke();
  }

  /* 嫁接桥: 跨域第二父 → 子, 金色虚线(交叉生长) */
  ctx.setLineDash([4, 3]);
  for (const n of data.nodes) {
    if (n.t === "Domain" || !vis.has(n.id)) continue;
    const C = pos.get(n.id); if (!C || !n.g.length) continue;
    for (const gr of n.g) {
      const G = pos.get(gr.id);
      if (!G || !vis.has(gr.id)) continue;
      ctx.strokeStyle = `rgba(217,179,108,${0.28 + gr.w * 0.35})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(G.x, G.y);
      ctx.bezierCurveTo(G.x + 40, G.y, C.x - 40, C.y, C.x, C.y);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  /* 节点: 类型色圆点; 叶尖=亮圈(边界); 交叉=金色小菱形 */
  let drawn = 0;
  for (const n of data.nodes) {
    if (n.t === "Domain" || !vis.has(n.id)) continue;
    const P = pos.get(n.id)!;
    drawn++;
    const st = TYPES[n.t] || TYPES.Topic;
    if (n.leaf && n.y! >= year - 60) {   /* 近期叶尖: 知识边界光圈 */
      ctx.fillStyle = "rgba(255,209,102,0.14)";
      ctx.beginPath(); ctx.arc(P.x, P.y, 9, 0, 7); ctx.fill();
    }
    ctx.fillStyle = st.color;
    ctx.beginPath(); ctx.arc(P.x, P.y, n.g.length ? 3.6 : 2.6, 0, 7); ctx.fill();
    if (n.g.length) {                    /* 交叉生长标记 */
      ctx.fillStyle = "#d9b36c";
      ctx.save(); ctx.translate(P.x, P.y - 7.5); ctx.rotate(Math.PI / 4);
      ctx.fillRect(-2.2, -2.2, 4.4, 4.4); ctx.restore();
    }
    /* 标签: 高连接度或近期叶尖 */
    if (n.deg >= 12 || (n.leaf && n.y! >= 1990) || hoverId === n.id) {
      ctx.fillStyle = hoverId === n.id ? "#ffd166" : "rgba(214,224,238,0.82)";
      ctx.font = hoverId === n.id ? "11px sans-serif" : "10px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(n.zh, P.x + 5, P.y - 4);
    }
  }
  (window as unknown as Record<string, unknown>).__TREE__ = { nodes: data.nodes.length, drawn, cross: data.meta.cross, year };
  /* 调试探针: 交互测试用 */
  const probe: Record<string, [number, number]> = {};
  for (const n of data.nodes) if (n.zh === "神经网络" || n.zh === "AlphaFold" || n.zh === "智能手机") {
    const P = pos.get(n.id); if (P) probe[n.zh] = [P.x, P.y];
  }
  (window as unknown as Record<string, unknown>).__TREE_PROBE__ = probe;
  /* 图例 */
  ctx.fillStyle = "rgba(217,179,108,0.85)"; ctx.font = "11px sans-serif"; ctx.textAlign = "left";
  ctx.fillText(`生命之树 · ${data.meta.nodes} 节点 · 交叉生长 ${data.meta.cross} 处 · 实线=生长嫩枝 · 金虚线=跨域嫁接 · 亮圈=叶尖(知识边界) · 拖动下方年代尺看树逐年生长`, 70, 24);
}

function queueDraw() {
  if (queued) return;
  queued = true;
  /* setTimeout 而非 rAF: 后台标签页 rAF 被节流会吞掉事件驱动的重绘;
   * 本画布按事件低频重绘, 不需要 vsync */
  setTimeout(() => { queued = false; drawTree(); }, 16);
}

async function buildTree() {
  const cv = document.getElementById("treeCv") as TvCanvas;
  if (!built) {
    built = true;
    if (!data) data = await loadTree();
    layout();
    const DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = CW * DPR; cv.height = CH * DPR;
    cv.style.width = CW + "px"; cv.style.height = CH + "px";
    cv._dpr = DPR;
    (document.getElementById("treeScroll") as HTMLElement).scrollLeft = 1900;
    /* 年代尺驱动生长: 轮询 S.year 变化 */
    let lastY = S.year;
    (function watch() {
      if (S.view === "tree") {
        if (S.year !== lastY) { lastY = S.year; queueDraw(); }
      }
      requestAnimationFrame(watch);
    })();
  }
  queueDraw();
}

let inited = false;
export function initTree() {
  if (inited) return;
  inited = true;
  viewBuilders.tree = () => { buildTree(); };
  const cvGetter = () => document.getElementById("treeCv") as TvCanvas | null;
  /* 悬停与点击 */
  document.addEventListener("mousemove", (ev) => {
    const cv = cvGetter();
    if (!cv || S.view !== "tree") return;
    const r = cv.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best: string | null = null, bd = 121;
    for (const n of data?.nodes || []) {
      if (n.t === "Domain") continue;
      const P = pos.get(n.id); if (!P) continue;
      const d = (P.x - mx) ** 2 + (P.y - my) ** 2;
      if (d < bd) { bd = d; best = n.id; }
    }
    if (best !== hoverId) { hoverId = best; queueDraw(); }
    cv.style.cursor = best ? "pointer" : "default";
  });
  document.addEventListener("click", (ev) => {
    const cv = cvGetter();
    if (!cv || S.view !== "tree" || !hoverId) return;
    const r = cv.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return;
    select(hoverId);
  });
}
