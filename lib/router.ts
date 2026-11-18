import { S, byId, setForceDraw } from "./state";
import { refreshHL } from "./render";

/* ---------- 视图切换与哈希路由 (js/app.js:1162-1211 搬运) ---------- */
export const VIEW_SECTIONS: Record<string, string> = { map: "view-map", flow: "view-flow", frontier: "view-frontier", timeline: "view-timeline", tree: "view-tree", galaxy: "view-galaxy", about: "view-about", api: "view-api", domain: "view-domain", curate: "view-curate" };
export const VIEW_HASH: Record<string, string> = { map: "atlas", flow: "flow", frontier: "frontier", timeline: "timeline", tree: "tree", galaxy: "galaxy", about: "about", api: "api", domain: "domain", curate: "curate" };
export const VIEW_TITLE: Record<string, string> = { map: "星图", flow: "河流 · 成熟度管道", frontier: "前沿", timeline: "时间轴", tree: "生命之树", galaxy: "星系 · 232万粒子", about: "图志", api: "开放 API", domain: "领域", curate: "策展台" };

/** 各视图注册懒构建器（FlowView/TimelineView 等在挂载时注册），解耦 route() 对视图模块的直接依赖。
 *  domain 构建器接收域节点 id（对应源码 renderDomain(domain)）。 */
export const viewBuilders: Record<string, (arg?: string) => void> = {};

/** 节点选中回调（route 的 #/node/:id 分支调用源码 select(arg)；AtlasMap 挂载时注册） */
export const routeSelect: { fn: ((id: string) => void) | null } = { fn: null };

export function setHash(h: string): void {
  if (location.hash !== h) history.replaceState(null, "", h);
}

export function switchView(v: string, opts?: { silent?: boolean; domain?: string }): void {
  opts = opts || {};
  S.view = v;
  /* 离开星图时清掉悬停: 隐藏画布上的 pointermove 不再触发, 陈旧 hover 会
   * 压住故事/选中节点的焦点(切回星图后"节点都不高亮"的根因) */
  if (v !== "map" && S.hov != null) { S.hov = null; refreshHL(); }
  setForceDraw(true);
  document.body.dataset.view = v;
  document.querySelectorAll<HTMLElement>(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === v));
  for (const k in VIEW_SECTIONS) document.getElementById(VIEW_SECTIONS[k])!.hidden = k !== v;
  if (v === "timeline") viewBuilders.timeline?.();
  if (v === "tree") viewBuilders.tree?.();
  if (v === "galaxy") viewBuilders.galaxy?.();
  if (v === "flow") viewBuilders.flow?.();
  if (v === "frontier") viewBuilders.frontier?.();
  if (v === "api") viewBuilders.api?.();
  if (v === "curate") viewBuilders.curate?.();
  if (v === "domain" && opts.domain) { S.domainId = opts.domain; viewBuilders.domain?.(opts.domain); }
  const h = v === "domain" ? "#/domain/" + (opts.domain || S.domainId) : "#/" + VIEW_HASH[v];
  setHash(h);
  document.title = VIEW_TITLE[v] + " · 知识大地 Terra Cognita";
}

export function route(): void {
  const h = location.hash.replace(/^#\/?/, "");
  if (!h) { switchView("map", { silent: true }); return; }
  const slash = h.indexOf("/");
  const head = slash < 0 ? h : h.slice(0, slash);
  const arg = slash < 0 ? null : h.slice(slash + 1);
  if (head === "node" && arg && (byId[arg] || arg.startsWith("cnt_"))) {
    /* cnt_ 纹理节点可能未载入 → select 内部自动拉桶展开 (v0.11 无限漫游)。
     * galaxy 等画布视图里点节点只开概念卡, 不强制切回星图 —— 否则用户被甩到
     * 一个 rAF 尚未画首帧的星图 = "什么都没有" (v0.13 实录事故) */
    if (S.view !== "map" && S.view !== "galaxy") { S.view = "map"; document.body.dataset.view = "map"; for (const k in VIEW_SECTIONS) document.getElementById(VIEW_SECTIONS[k])!.hidden = k !== "map"; }
    routeSelect.fn?.(arg);
    S.needFly = arg;   /* 相机飞行推迟到画布尺寸就绪(切回星图时已聚焦该节点) */
  } else if (head === "domain" && arg && byId[arg]) {
    switchView("domain", { domain: arg });
  } else {
    const v = Object.keys(VIEW_HASH).find(k => VIEW_HASH[k] === head) || "map";
    switchView(v, { silent: true });
  }
}
/* 源码此处还有 window.addEventListener("hashchange", route) 与 .tab onclick 绑定 —— 由 Task 7 的 AtlasMap useEffect 注册，router.ts 只提供 route/switchView 导出 */
