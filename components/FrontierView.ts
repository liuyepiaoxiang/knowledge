/* 前沿视图(四张榜单)与领域门户。搬运自 js/app.js:1363-1511, 函数体逐字保留。
 * 改动点:
 *  - 源码无顶层 DOM 引用(全部 getElementById 在函数体内), 仅加 as HTMLElement 断言。
 *  - 路由接线: viewBuilders.frontier 对应源码 switchView 的 "if (v === 'frontier') buildFrontier()"
 *    (js/app.js:1091), viewBuilders.domain 对应 "if (v === 'domain' && opts.domain) renderDomain(opts.domain)"
 *    (js/app.js:1094, S.domainId 由 router.switchView 写入)——经 initFrontier() 注册, AtlasMap boot 调用。
 *  - heatBtn 监听在源码 buildFrontier 末尾(1464-1469), 原样保留; S.heat 已在 lib/state.ts。
 *  - 类型驱动微调: deg!/out! 断言、jaccard common 显式 string[]、renderDomain 的 events/years
 *    filter 加类型谓词(born 收窄为 number, 与 TimelineView 同法)——语义与源码一致。
 */
import { DOMAINS_, E, NODES_, S, byId } from "../lib/state";
import type { GraphNode, GrowthData } from "../lib/types";
import { TYPES } from "../lib/theme";
import { switchView, viewBuilders } from "../lib/router";
import { flyTo } from "../lib/render";
import { select } from "./ConceptPanel";
import { loadGrowth } from "../lib/loader";

/* ---------- 前沿视图 ---------- */
/* 源码 js/app.js:1363 的全局 Set(唯一一处定义, jaccardPairs 与 buildMetrics 共用)——
 * MetricsBox.ts 相对路径 import 复用, 故 export。 */
export const TYPED_EDGE_TYPES = new Set(["depends_on", "enables", "applied_in", "explains",
  "inspired_by", "composes_of", "solves", "transfers_to", "supersedes", "refines",
  "feeds_back", "formalizes", "engineers", "productizes", "accelerated"]);

function jaccardPairs() {
  /* v2: 邻域只计类型化语义边(奠基/使能/应用...), 共现纹理不参与 */
  const pool = NODES_.filter(n => n.deg! >= 3 && !["Domain", "Field", "Event", "Person", "Topic"].includes(n.t));
  const nb: Record<string, Set<string>> = {};
  pool.forEach(n => { nb[n.id] = new Set(); });
  for (const e of E) {
    if (!TYPED_EDGE_TYPES.has(e.type)) continue;
    if (nb[e.from] && nb[e.to]) { nb[e.from].add(e.to); nb[e.to].add(e.from); }
  }
  const hasEdge = new Set<string>(E.filter(e => TYPED_EDGE_TYPES.has(e.type) || e.type === "relates_to")
                          .map(e => e.from + "|" + e.to));
  const out = [];
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    const a = pool[i], b = pool[j];
    if (hasEdge.has(a.id + "|" + b.id) || hasEdge.has(b.id + "|" + a.id)) continue;
    let common: string[] = [];
    nb[a.id].forEach(x => { if (nb[b.id].has(x)) common.push(x); });
    if (common.length < 1) continue;
    const uni = new Set([...nb[a.id], ...nb[b.id]]).size;
    let score = common.length / uni;
    if (a.dom !== b.dom) score += 0.15;
    out.push({ a, b, common: common.length, score, via: common.slice(0, 3).map(id => byId[id].zh) });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 12);
}
function bottleneckImpact() {
  /* 瓶颈传导: 该堵点若解除, 沿奠基/组合方向两跳内有多少节点受益 */
  const out = [];
  for (const e of E) if (e.type === "blocked_by") {
    const tech = byId[e.from];
    const seen = new Set([e.from]);
    let frontier: string[] = [e.from], impact = 0;
    for (let d = 0; d < 2; d++) {
      const next = [];
      for (const id of frontier)
        for (const ee of byId[id].out!)
          if ((ee.type === "enables" || ee.type === "composes_of" || ee.type === "productizes") &&
              !seen.has(ee.to)) { seen.add(ee.to); next.push(ee.to); impact++; }
      frontier = next;
    }
    out.push({ a: byId[e.from], b: byId[e.to], impact });
  }
  return out;
}
function growthRank() {
  return DOMAINS_.map(d => {
    const all = NODES_.filter(n => n.dom === d.id);
    const recent = all.filter(n => (n.born || 0) >= 2005).length;
    return { zh: d.zh, recent, total: all.length };
  }).filter(x => x.recent > 0).sort((a, b) => b.recent - a.recent);
}

/* ---------- OpenAlex 真实生长 (v0.10) ---------- */
let growthCache: GrowthData | null = null;
const COMPLETE_YEAR = 2024;   // 2025/2026 尚不完整, 曲线与增速只算到 2024

/** 域内取 works 最大的概念为代表序列(近似, 避免跨概念重复计数), 附概念名供展示 */
function domainSeries(g: GrowthData, domId: string): { series: [number, number][]; concept: string } | null {
  const dom = g.domains[domId];
  if (!dom) return null;
  let best: [number, number][] = [];
  let bestName = "";
  for (const [concept, series] of Object.entries(dom)) {
    const filtered = series.filter(([y]) => y <= COMPLETE_YEAR);
    const last = filtered[filtered.length - 1]?.[1] || 0;
    if (last > (best[best.length - 1]?.[1] || 0)) { best = filtered; bestName = concept; }
  }
  return best.length ? { series: best, concept: bestName } : null;
}
function growthRate(series: [number, number][]): number | null {
  const y2019 = series.find(([y]) => y === 2019)?.[1];
  const y2024 = series.find(([y]) => y === COMPLETE_YEAR)?.[1];
  if (!y2019 || !y2024) return null;
  return y2024 / y2019 - 1;
}
function sparkline(series: [number, number][], w = 150, h = 28): string {
  if (series.length < 4) return "";
  const ys = series.filter(([y]) => y >= 1920);
  const max = Math.max(...ys.map(p => p[1]));
  const min = 0;
  const pts = ys.map(([year, v], i) => {
    const x = (i / (ys.length - 1)) * w;
    const y = h - 2 - (Math.log10(Math.max(v, 1)) / Math.log10(max || 1)) * (h - 6);
    return x.toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block;margin-top:5px">
    <polyline points="${pts}" fill="none" stroke="#d9b36c" stroke-width="1.3" opacity="0.9"/>
    <polyline points="0,${h - 2} ${pts.split(' ').map(p => p.split(',')[0] + ',' + (h - 2)).join(' ')} ${w},${h - 2}"
      fill="rgba(217,179,108,0.08)" stroke="none"/></svg>`;
}
async function renderRealGrowth() {
  const grBox = document.getElementById("frGrowth");
  if (!grBox) return;
  try { growthCache = growthCache || await loadGrowth(); } catch { return; }
  const g = growthCache;
  const rows: { zh: string; rate: number | null; series: [number, number][]; concept?: string; nodes2019?: number }[] = [];
  for (const d of DOMAINS_) {
    const hit = domainSeries(g, d.id);
    if (!hit) {
      const fallback = growthRank().find(x => x.zh === d.zh);
      if (fallback && fallback.recent > 0) rows.push({ zh: d.zh, rate: null, series: [], nodes2019: fallback.recent });
      continue;
    }
    rows.push({ zh: d.zh, rate: growthRate(hit.series), series: hit.series, concept: hit.concept });
  }
  rows.sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
  grBox.innerHTML = rows.map(r => {
    const pct = r.rate !== null ? Math.round(r.rate * 100) : null;
    const sub = r.rate !== null
      ? `<span style="color:var(--dim)">${r.concept}</span> · 2019→2024 论文量 <b style="color:${pct! >= 30 ? "#5fd68a" : pct! >= 0 ? "#d9b36c" : "#e2606b"}">${pct! >= 0 ? "+" : ""}${pct}%</b> · ${r.series[r.series.length - 1]?.[1].toLocaleString()} 篇/年`
      : `2005 年以来新增 ${r.nodes2019} 节点(估算)`;
    return `<div class="fr-item"><div class="fr-names">${r.zh}</div>
      <div class="fr-sub">${sub}</div>${sparkline(r.series)}
      <div class="fr-bar"><i style="width:${r.rate !== null ? Math.min(100, Math.max(4, (r.rate! + 0.2) * 100)) : 20}%"></i></div></div>`;
  }).join("") + `<div class="fr-sub" style="margin-top:6px">数据源: OpenAlex 1.8 亿篇论文实测 (CC0) · 1920-2024 对数曲线</div>`;
}

/** 领域门户生长区块: 在 dom-hero 后注入该域真实论文量曲线 */
export async function renderDomainGrowth(id: string) {
  const box = document.getElementById("domGrowth");
  if (!box) return;
  try { growthCache = growthCache || await loadGrowth(); } catch { box.remove(); return; }
  if (!box.isConnected) return;   /* 用户已切走, 旧响应作废 */
  const hit = domainSeries(growthCache!, id);
  if (!hit) { box.remove(); return; }
  const rate = growthRate(hit.series);
  const pct = rate !== null ? Math.round(rate * 100) : null;
  const recent = hit.series.filter(([y]) => y >= 2010);
  box.innerHTML = `<div class="dom-card"><h3>真实生长 · OpenAlex 实测论文量</h3>` +
    `<div class="fr-sub">代表概念 <b>${hit.concept}</b>` +
    (pct !== null ? ` · 2019→2024 <b style="color:${pct >= 30 ? "#5fd68a" : pct >= 0 ? "#d9b36c" : "#e2606b"}">${pct >= 0 ? "+" : ""}${pct}%</b>` : "") +
    ` · 近年 ${(recent[0]?.[1] || 0).toLocaleString()}→${(recent[recent.length - 1]?.[1] || 0).toLocaleString()} 篇/年</div>` +
    sparkline(hit.series, 420, 60) +
    `<div class="fr-sub" style="margin-top:4px">对数尺度 · 1920–2024 (CC0)</div></div>`;
}
function buildFrontier() {
  if ((document.getElementById("frActive") as HTMLElement).childElementCount) return;
  const act = NODES_.filter(n => n.born! >= 1950 && n.deg! >= 4 && !["Event", "Person"].includes(n.t))
    .sort((a, b) => (b.born! + b.deg! * 1.5) - (a.born! + a.deg! * 1.5)).slice(0, 12);
  (document.getElementById("frActive") as HTMLElement).innerHTML = act.map((n, i) =>
    '<div class="fr-item" data-go="' + n.id + '"><div class="fr-names"><i class="dot" style="background:' + TYPES[n.t].color + '"></i>' +
    n.zh + '<span class="x">·' + TYPES[n.t].zh + "</span></div><div class='fr-sub'>" + n.born + " 年生 · " + n.deg + " 条连接 · " + (n.status || "") + "</div>" +
    '<div class="fr-bar"><i style="width:' + Math.min(100, (n.born! - 1940) / 0.9) + '%"></i></div></div>').join("");
  const blocks = [];
  for (const e of E) if (e.type === "blocked_by") blocks.push({ a: byId[e.from], b: byId[e.to] });
  const openPr = NODES_.filter(n => n.t === "Problem" && (n.status === "前沿" || n.status === "争议"));
  (document.getElementById("frBlock") as HTMLElement).innerHTML =
    blocks.map(x => '<div class="fr-item" data-imp="' + x.a.id + '" data-go="' + x.a.id + '"><div class="fr-names"><i class="dot" style="background:' + TYPES[x.a.t].color + '"></i>' + x.a.zh + '<span class="x">受制于</span><i class="dot" style="background:' + TYPES[x.b.t].color + '"></i>' + x.b.zh + "</div>" +
      "<div class='fr-sub'>" + (x.a.one || "") + "</div></div>").join("") +
    openPr.map(n => '<div class="fr-item" data-go="' + n.id + '"><div class="fr-names"><i class="dot" style="background:' + TYPES[n.t].color + '"></i>' +
      n.zh + '<span class="x">' + n.status + "</span></div><div class='fr-sub'>" + n.one + "</div></div>").join("");
  const pairs = jaccardPairs();
  (document.getElementById("frPairs") as HTMLElement).innerHTML = pairs.map(p =>
    '<div class="fr-item"><div class="fr-names"><span data-go="' + p.a.id + '" style="cursor:pointer"><i class="dot" style="background:' + TYPES[p.a.t].color + '"></i>' + p.a.zh + "</span>" +
    '<span class="x">×</span><span data-go="' + p.b.id + '" style="cursor:pointer"><i class="dot" style="background:' + TYPES[p.b.t].color + '"></i>' + p.b.zh + "</span></div>" +
    "<div class='fr-sub'>经 " + (p.via.join("、") || "共同邻居") + " 传递 · 相似度 " + p.score.toFixed(2) + " — 尚无边直接相连</div>" +
    '<div class="fr-bar"><i style="width:' + Math.round(Math.min(1, p.score) * 100) + '%"></i></div></div>').join("");
  document.querySelectorAll("#view-frontier [data-go]").forEach(el => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-go");
      switchView("map"); select(id); flyTo(id!);
    });
  });
  /* 生长大陆榜: 优先 OpenAlex 实测, 无数据时降级为节点计数 */
  renderRealGrowth();
  const gr = growthRank();
  const grBox = document.getElementById("frGrowth");
  if (grBox && !grBox.childElementCount) grBox!.innerHTML = gr.map(g =>
    '<div class="fr-item"><div class="fr-names">' + g.zh + '</div><div class="fr-sub">2005 年以来新增 ' +
    g.recent + ' 节点 / 全域 ' + g.total + '</div><div class="fr-bar"><i style="width:' +
    Math.round(g.recent / Math.max(1, gr[0].recent) * 100) + '%"></i></div></div>').join("");
  /* 瓶颈影响面 */
  const bl = bottleneckImpact();
  const blBox = document.getElementById("frBlock");
  if (blBox && bl.length) {
    bl.forEach(x => {
      const first = blBox.querySelector<HTMLElement>('[data-imp="' + x.a.id + '"] .fr-sub');
      if (first && x.impact > 0) first.textContent += " · 若解除, 两跳内受益节点 " + x.impact + " 个";
    });
  }
  (document.getElementById("heatBtn") as HTMLElement).onclick = () => {
    S.heat = !S.heat;
    document.getElementById("heatBtn")!.classList.toggle("on", S.heat);
    document.getElementById("heatBtn")!.textContent = S.heat ? "❚❚ 热力层已开启(按出生年着色, 越红越年轻) — 点击返回" : "▷ 在星图上叠加生长热力层";
    switchView("map");
  };
}

/* ---------- 领域门户 ---------- */
type BornNode = GraphNode & { born: number };
function renderDomain(id: string) {
  const d = byId[id];
  const members = NODES_.filter(n => n.dom === id && n.t !== "Domain");
  const fields = members.filter(n => n.t === "Field");
  const events = members.filter((n): n is BornNode => n.t === "Event" && n.born != null).sort((a, b) => a.born - b.born);
  const years = members.filter((n): n is BornNode => !!n.born).map(n => n.born);
  const edgesIn = E.filter(e => byId[e.from].dom === id || byId[e.to].dom === id).length;
  let html = '<div class="dom-hero"><div class="dm-type">学科域 · DOMAIN</div><h1>' + d.zh + "</h1>" +
    '<div class="dm-en">' + d.en + "</div>" +
    '<div class="dm-stats"><span><b>' + members.length + "</b>节点</span><span><b>" + edgesIn + "</b>条边</span>" +
    (years.length ? '<span><b>' + Math.min.apply(null, years) + "–" + Math.max.apply(null, years) + "</b>时间跨度</span>" : "") + "</div>" +
    '<p class="dm-one">' + d.one + "</p>" +
    '<button class="ghost-btn" id="domMap">▷ 在星图中查看</button></div>' +
    '<div id="domGrowth"></div>';
  html += '<div class="dom-body">';
  html += '<div class="dom-card"><h3>子领域</h3>';
  for (const f of fields) {
    const kids = NODES_.filter(n => n.out!.some(e => e.type === "part_of" && e.to === f.id))
      .sort((a, b) => b.deg! - a.deg!);
    html += '<div class="dom-field"><div class="df-name">' + f.zh + "<span>" + kids.length + " 个节点</span></div><div class='dom-chips'>";
    for (const kn of kids.slice(0, 10)) {
      html += '<a data-go="' + kn.id + '"><i class="dot" style="background:' + TYPES[kn.t].color + '"></i>' + kn.zh + "</a>";
    }
    if (kids.length > 10) html += '<a style="cursor:default">…+' + (kids.length - 10) + "</a>";
    html += "</div></div>";
  }
  html += "</div>";
  html += '<div class="dom-card"><h3>里程碑事件</h3>';
  for (const evn of events) html += '<div class="dom-event"><b>' + evn.born + "</b><span>" + evn.zh + "</span></div>";
  html += "</div></div>";
  (document.getElementById("view-domain") as HTMLElement).innerHTML = html;
  document.getElementById("domMap")!.onclick = () => { switchView("map"); flyTo(id, 1.1); };
  renderDomainGrowth(id);   /* 异步注入真实生长曲线, 慢于骨架渲染 */
  document.querySelectorAll("#view-domain [data-go]").forEach(el => {
    el.addEventListener("click", () => {
      const gid = el.getAttribute("data-go");
      switchView("map"); select(gid); flyTo(gid!);
    });
  });
}

let inited = false;
export function initFrontier() {
  if (inited) return;   /* dev StrictMode 双挂载守卫 */
  inited = true;
  viewBuilders.frontier = () => { buildFrontier(); };   /* js/app.js:1091 */
  viewBuilders.domain = (id?: string) => { if (id) renderDomain(id); };   /* js/app.js:1094 (S.domainId 由 router 写入) */
}
