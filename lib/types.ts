/** 节点。字段命名与 scripts/export.py 输出一致；st(种子层)/status(导出层) 同义 */
export interface GraphNode {
  id: string;
  t: string; // Domain|Field|Theory|Tech|Material|Event|Question|Topic|Person|...
  zh: string;
  en?: string | null;
  dom: string;
  born?: number | null;
  died?: number | null;
  one?: string | null;
  why?: string | null;
  ex?: string | null;
  ev?: (string | number)[];
  conf?: number;
  st?: string | null;
  status?: string | null;
  tr?: string | null;
  /** 运行时字段（initGraph/mergeExt 填充） */
  idx?: number;
  deg?: number;
  out?: GraphEdge[];
  in?: GraphEdge[];
}

export interface GraphEdge {
  from: string;
  to: string;
  type: string;
  w: number;
  since: number | null;
  grade: string;
  ctx: string | null;
}

/** 导出层边为元组: [from, to, type, w, since, (ctx)?] */
export type EdgeTuple = (string | number | null)[];

export interface Domain {
  id: string;
  zh: string;
  en?: string;
}

export interface StoryStep {
  id: string;
  text: string;
}

export interface Story {
  id: string;
  zh: string;
  desc?: string;
  steps: StoryStep[];
}

/** public/data/core.json */
export interface GraphCore {
  domains: Domain[];
  nodes: GraphNode[];
  edges: EdgeTuple[];
  stories: Story[];
}

/** public/data/ext.json（ConceptNet 扩展层） */
export interface ExtData {
  nodes: GraphNode[];
  edges: EdgeTuple[];
}

/** public/data/meta.json */
export interface Meta {
  name: string;
  edition: string;
  generated: string;
  counts: { nodes: number; edges: number; domains: number };
  layers: { B: number; C: number };
  license: string;
  domains: Domain[];
}

export function toEdge(e: EdgeTuple): GraphEdge {
  return {
    from: String(e[0]),
    to: String(e[1]),
    type: String(e[2]),
    w: e[3] == null ? 0.5 : Number(e[3]),
    since: e[4] == null ? null : Number(e[4]),
    grade: e[2] === "marks" ? "A" : "B",
    ctx: e.length > 5 ? String(e[5]) : null,
  };
}

/** OpenAlex 真实生长曲线 (growth.json) */
export interface GrowthData {
  source: string;
  retrieved: string;
  domains: Record<string, Record<string, [number, number][]>>; // domId -> concept -> [year, works][]
}

/** 生命之树 (tree.json, build_tree.py 生成) */
export interface TreeGraft { id: string; zh: string; dom: string; w: number }
export interface TreeNode {
  id: string; zh: string; t: string; dom: string;
  y: number | null;          /* 出生年; 域根=域内最早年 */
  p: string | null;          /* 树父(生长来源) */
  g: TreeGraft[];            /* 跨域嫁接(交叉生长证据) */
  leaf: boolean;             /* 无子 → 知识边界叶尖 */
  deg: number;
}
export interface TreeData {
  meta: { generated: string; nodes: number; cross: number; roots: number };
  domains: { id: string; zh: string }[];
  nodes: TreeNode[];
}

/** 百万纹理层 (idx.json / tex_NN.json, build_texture.py 生成) */
export type TextureIdx = [string, string, number, number][];   // [zh, id, deg, bucket]
export interface TextureBucket {
  n: Record<string, [string, string, string, number]>;  // id -> [zh, t, dom, deg]
  e: [string, string, string, number][];                // [src, dst, type, w]
}
