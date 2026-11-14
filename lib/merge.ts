/* 运行时图合并: 百万纹理层按需并入 (与 AtlasMap.mergeExt 同法, 供 SearchBox 点击纹理命中时用;
 * 独立成模块避免 AtlasMap↔SearchBox 循环依赖) */
import { CN_TOPIC_EDGES, DOMAIN_IDS, E, NODES_, P, byId, setCNAll, setForceDraw } from "./state";
import type { EdgeTuple, GraphEdge, GraphNode, TextureBucket, TextureIdx } from "./types";
import { reheat, sendSimAdd } from "./sim";
import { loadIdx, loadTextureBucket } from "./loader";

/* idx 懒加载单例 (SearchBox/ConceptPanel 共用) */
let idxPromise: Promise<TextureIdx> | null = null;
export function ensureIdx(): Promise<TextureIdx> {
  if (!idxPromise) idxPromise = loadIdx().catch(() => { idxPromise = null; return [] as TextureIdx; });
  return idxPromise;
}

/** 未载入的 cnt_ 纹理节点: 查 idx 桶号 → 拉桶 → 合并一跳邻域 */
export function expandCnt(id: string): Promise<boolean> {
  return ensureIdx().then(idx => {
    const hit = idx.find(r => r[1] === id);
    if (!hit) return false;
    return loadTextureBucket(hit[3]).then((bk: TextureBucket) => {
      mergeGraph(Object.entries(bk.n).map(([nid, rec]) => texNode(nid, rec)),
                 bk.e as EdgeTuple[]);
      return byId[id] != null;
    });
  });
}

export function mergeGraph(nodes: GraphNode[], edges: EdgeTuple[]): void {
  const fresh: GraphNode[] = [];
  for (const n of nodes) {
    if (byId[n.id]) continue;   /* 幂等: 已并入的跳过 */
    n.deg = 0; n.out = []; n.in = []; n.idx = NODES_.length;
    NODES_.push(n); byId[n.id] = n;
    fresh.push(n);
  }
  let added = 0;
  for (const e of edges) {
    const a = byId[String(e[0])], b = byId[String(e[1])];
    if (!a || !b) continue;
    const edge: GraphEdge = { from: String(e[0]), to: String(e[1]), type: String(e[2]),
                              w: e[3] == null ? 0.5 : Number(e[3]),
                              since: e[4] == null ? null : Number(e[4]),
                              grade: "C",
                              ctx: e.length > 5 ? String(e[5]) : null };
    a.out!.push(edge); b.in!.push(edge);
    a.deg!++; b.deg!++;
    if (a.t === "Topic" && b.t === "Topic") CN_TOPIC_EDGES.push(edge);
    else E.push(edge);
    added++;
  }
  if (!fresh.length && !added) return;
  setCNAll(E.concat(CN_TOPIC_EDGES));
  if (fresh.length) {
    reheat(0.15);
    const count = fresh.length;
    const px = new Float32Array(count), py = new Float32Array(count);
    const isT = new Uint8Array(count), dI = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const n = fresh[i];
      px[i] = P.x[n.idx!] || 0; py[i] = P.y[n.idx!] || 0;
      isT[i] = 1; dI[i] = DOMAIN_IDS.indexOf(n.dom) & 0xFF;
    }
    sendSimAdd(count, px, py, isT, dI);
  }
  setForceDraw(true);
}

/** 纹理桶记录 → GraphNode */
export function texNode(id: string, rec: [string, string, string, number]): GraphNode {
  return {
    id, t: rec[1], zh: rec[0], en: rec[0], dom: rec[2], born: null, died: null,
    one: rec[0] + " (纹理层)", why: null, ex: null,
    ev: ["C", "ConceptNet 5.7 全语言导入 (CC BY-SA 4.0)"],
    conf: 0.5, status: null, tr: null,
  };
}
