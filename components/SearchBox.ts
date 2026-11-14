/* 搜索框。搬运自 js/app.js:908-937(搜索输入+下拉) 与 1203-1210(全局 Escape 按键,
 * 其三个分支分别依赖 searchDrop/endStory/select, 就近收入本模块), 函数体逐字保留。
 * 改动点: 元素引用与监听注册收进 initSearch()(AtlasMap boot 调用, 带 inited 守卫)、
 * TS 空值断言。下拉 innerHTML 的插值全部来自本项目静态数据(core.json 节点名/类型色),
 * 不含用户输入(searchInput.value 仅用于过滤, 不拼进 HTML)。
 */
import { NODES_, S, byId, setForceDraw } from "../lib/state";
import { TYPES } from "../lib/theme";
import { flyTo } from "../lib/render";
import { select } from "./ConceptPanel";
import { endStory } from "./Stories";
import { loadIdx, loadTextureBucket } from "../lib/loader";
import { mergeGraph, texNode } from "../lib/merge";

/* ---------- 百万纹理层搜索 (v0.11 P2) ----------
 * idx.json (度>=30, 20.8万条) 懒加载一次; 命中后点击拉对应 tex_NN 桶(~4MB)合并一跳邻域 */
let idxPromise: Promise<[string, string, number, number][]> | null = null;
function ensureIdx() {
  if (!idxPromise) idxPromise = loadIdx().catch(() => { idxPromise = null; return [] as [string, string, number, number][]; });
  return idxPromise;
}

let inited = false;
export function initSearch() {
  if (inited) return;   /* dev StrictMode 双挂载守卫 */
  inited = true;
  const searchInput = document.getElementById("search") as HTMLInputElement;
  const searchDrop = document.getElementById("searchDrop") as HTMLElement;
  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) { searchDrop.hidden = true; return; }
    const hits = NODES_.filter(n => n.zh.toLowerCase().includes(q) || (n.en || "").toLowerCase().includes(q)).slice(0, 9);
    let html = hits.map(n =>
      '<div class="sd-item" data-id="' + n.id + '"><span class="sd-dot" style="background:' + TYPES[n.t].color + '"></span>' +
      n.zh + '<span class="sd-en">' + TYPES[n.t].zh + (n.born ? " · " + n.born : "") + "</span></div>").join("");
    searchDrop.innerHTML = html || '<div class="sd-tex-loading">正在检索 232 万节点索引…</div>';
    searchDrop.hidden = false;
    /* 纹理层命中: 度排序取前 6 */
    ensureIdx().then(idx => {
      if (searchInput.value.trim().toLowerCase() !== q) return;   /* 输入已变, 丢弃过期结果 */
      const tex = idx.filter(r => r[0].toLowerCase().includes(q))
                     .sort((a, b) => b[2] - a[2]).slice(0, 6);
      if (!tex.length) { if (!hits.length) searchDrop.hidden = true; return; }
      searchDrop.insertAdjacentHTML("beforeend",
        '<div class="sd-tex-head">纹理层命中 ' + tex.length + ' · 度排序</div>' +
        tex.map(r => '<div class="sd-item sd-tex" data-tid="' + r[1] + '"><span class="sd-dot" style="background:#d9b36c"></span>' +
          r[0] + '<span class="sd-en">deg ' + r[2] + " · C</span></div>").join(""));
      const bucketMap = new Map(tex.map(r => [r[1], r[3]] as [string, number]));
      searchDrop.querySelectorAll<HTMLElement>(".sd-tex").forEach(el => {
        el.onmousedown = ev => {
          ev.preventDefault();
          const tid = el.getAttribute("data-tid")!;
          const r3 = bucketMap.get(tid) ?? 0;
          el.textContent = "载入邻域…";
          loadTextureBucket(Number(r3)).then(bk => {
            const ns = Object.entries(bk.n).map(([id, rec]) => texNode(id, rec));
            mergeGraph(ns, bk.e as (string | number | null)[][]);
            if (!byId[tid]) { el.textContent = "未找到"; return; }
            select(tid); flyTo(tid);
            if (S.view !== "map") setForceDraw(true);
          }).catch(() => { el.textContent = "载入失败"; });
          searchDrop.hidden = true; searchInput.value = ""; searchInput.blur();
        };
      });
    });
    searchDrop.querySelectorAll<HTMLElement>(".sd-item:not(.sd-tex)").forEach(el => {
      el.onmousedown = ev => {
        ev.preventDefault();
        const id = el.getAttribute("data-id")!;
        select(id); flyTo(id);
        searchDrop.hidden = true; searchInput.value = ""; searchInput.blur();
      };
    });
  });
  searchInput.addEventListener("keydown", ev => {
    if (ev.key === "Enter") {
      const first = searchDrop.querySelector(".sd-item");
      if (first) { const id = first.getAttribute("data-id"); select(id); flyTo(id!); searchDrop.hidden = true; searchInput.value = ""; searchInput.blur(); }
    }
    if (ev.key === "Escape") { searchDrop.hidden = true; searchInput.blur(); }
  });
  searchInput.addEventListener("blur", () => setTimeout(() => { searchDrop.hidden = true; }, 180));

  /* ---------- 全局按键 (js/app.js:1203-1210 原样) ---------- */
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") {
      if (!searchDrop.hidden) { searchDrop.hidden = true; return; }
      if (S.story) { endStory(); return; }
      if (S.sel) select(null);
    }
  });
}
