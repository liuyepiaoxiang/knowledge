import type { ExtData, GraphCore, GrowthData, Meta, TextureBucket, TextureIdx, TreeData } from "./types";

/* 会话内缓存穿透: 同一会话里数据只拉一次, 重开页面/硬刷新后重新拉取。
 * 静态托管常给 JSON 发启发式缓存, 导出更新后页面会读到旧数据 —— 用
 * cache:"no-cache" 协商, 304 时仍走浏览器缓存, 不浪费带宽。 */
async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(`加载失败 ${url} (HTTP ${r.status})`);
  return r.json() as Promise<T>;
}

export function loadCore(): Promise<GraphCore> {
  return fetchJson<GraphCore>("/data/core.json");
}

export function loadExt(): Promise<ExtData> {
  return fetchJson<ExtData>("/data/ext.json");
}

export function loadMeta(): Promise<Meta> {
  return fetchJson<Meta>("/data/meta.json");
}

export function loadGrowth(): Promise<GrowthData> {
  return fetchJson<GrowthData>("/data/growth.json");
}

export function loadTree(): Promise<TreeData> {
  return fetchJson<TreeData>("/data/tree.json");
}

export function loadIdx(): Promise<TextureIdx> {
  return fetchJson<TextureIdx>("/data/idx.json");
}

export function loadTextureBucket(b: number): Promise<TextureBucket> {
  return fetchJson<TextureBucket>("/data/tex_" + String(b).padStart(2, "0") + ".json");
}
