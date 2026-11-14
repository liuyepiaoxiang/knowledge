# -*- coding: utf-8 -*-
"""cn_full_import.py — ConceptNet 全语言纹理层导入 (P1, 2026-11-14)
本地 6/23 分片, 跳过 zh(已在 cn_ 层), 度>=3 过滤 → cnt_ 节点(全库, 不进前端数据文件)
运行: python scripts/cn_full_import.py
"""
import glob, hashlib, sqlite3, sys, time
from collections import Counter
from pathlib import Path

import pyarrow.parquet as pq

ROOT = Path(__file__).resolve().parents[1]

# ConceptNet rel → 本项目边类型 (与 cn_import.py 同表)
REL = {
    "RelatedTo": "relates_to", "IsA": "relates_to", "PartOf": "part_of",
    "UsedFor": "applied_in", "CapableOf": "relates_to", "AtLocation": "relates_to",
    "Causes": "enables", "HasProperty": "relates_to", "Desires": "relates_to",
    "CreatedBy": "relates_to", "HasA": "composes_of", "MotivatedByGoal": "relates_to",
    "HasSubevent": "relates_to", "HasPrerequisite": "depends_on", "CausesDesire": "enables",
    "HasFirstSubevent": "relates_to", "HasLastSubevent": "relates_to",
    "Entails": "depends_on", "MannerOf": "refines", "Synonym": "relates_to",
    "Antonym": "relates_to", "SimilarTo": "relates_to", "DerivedFrom": "inspired_by",
    "SymbolOf": "relates_to", "DefinedAs": "explains", "ReceivesAction": "relates_to",
    "InstanceOf": "part_of", "FormOf": "refines", "EtymologicallyDerivedFrom": "inspired_by",
    "EtymologicallyRelatedTo": "relates_to", "ExternalURL": None,
}
MIN_DEG = 3
KEEP_LANGS = None  # None = 全部语言(zh 除外)

def term_key(arg: str) -> tuple[str, str] | None:
    """'/c/en/quantum_computing' → ('en', 'quantum computing')"""
    parts = arg.split("/")
    if len(parts) < 4 or parts[1] != "c":
        return None
    return parts[2], parts[3].replace("_", " ").strip()

def nid(key: str) -> str:
    return "cnt_" + hashlib.md5(key.encode("utf-8")).hexdigest()[:10]

def main():
    t0 = time.time()
    shards = sorted(glob.glob(str(ROOT / "data/corpus/dump/cn-train-*.parquet")))
    print(f"分片: {len(shards)}")

    # ---- pass 1: 统计度(全语言, 含 zh 但导入时跳过 zh 边) ----
    deg = Counter()
    rows_buf = []          # (rel, k1, k2, w)
    for si, f in enumerate(shards):
        t = pq.read_table(f, columns=["rel", "arg1", "arg2", "weight"])
        rel_col, a1, a2, w_col = t["rel"], t["arg1"], t["arg2"], t["weight"]
        n = 0
        for i in range(t.num_rows):
            r = (rel_col[i].as_py() or "").replace("/r/", "")
            if r not in REL or REL[r] is None:
                continue
            k1 = term_key(a1[i].as_py() or "")
            k2 = term_key(a2[i].as_py() or "")
            if not k1 or not k2 or k1 == k2:
                continue
            w = w_col[i].as_py()
            rows_buf.append((REL[r], k1, k2, 1.0 if w is None else float(w)))
            deg[k1] += 1; deg[k2] += 1
            n += 1
        print(f"[{si+1}/{len(shards)}] {Path(f).name}: +{n:,} 断言 ({time.time()-t0:.0f}s)", flush=True)
    kept = {k for k, v in deg.items() if v >= MIN_DEG and k[0] != "zh"}
    print(f"断言 {len(rows_buf):,} · 候选概念(度>={MIN_DEG}, 非zh) {len(kept):,}")

    # ---- pass 2: 入库 ----
    con = sqlite3.connect(ROOT / "atlas.db")
    cur = con.cursor()
    cur.execute("SELECT zh FROM nodes WHERE id LIKE 'cn_%'")
    existing_zh = {r[0] for r in cur.fetchall()}   # zh 层去重(同面概念不再进 cnt_)
    # cnt_ 幂等: 已有 cnt_ 同 key 跳过
    cur.execute("SELECT en FROM nodes WHERE id LIKE 'cnt_%'")
    existing_en = {r[0] or "" for r in cur.fetchall()}

    new_nodes = []
    for k in kept:
        lang, surf = k
        if surf in existing_zh or surf in existing_en:
            continue
        new_nodes.append((nid(lang + "/" + surf), "Topic", surf, surf, "dom_extern",
                          None, None, surf, None, None, None, None, 0.5, deg[k]))
    cur.executemany("""INSERT OR IGNORE INTO nodes
        (id,type,zh,en,domain,born,died,one_liner,why,example,status,tradition,confidence,degree)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", new_nodes)
    cur.executemany("INSERT OR IGNORE INTO evidence VALUES (?,?,?)",
                    [(n[0], "C", "ConceptNet 5.7 全语言导入 (CC BY-SA 4.0)") for n in new_nodes])

    id_of = {n[3]: n[0] for n in new_nodes}          # surf -> cnt_ id
    edges, seen = [], set()
    for rel_t, k1, k2, w in rows_buf:
        if k1[0] == "zh" or k2[0] == "zh":
            continue
        i1 = id_of.get(k1[1]); i2 = id_of.get(k2[1])
        if i1 and i2:
            key = (i1, i2, rel_t)
            if key in seen:
                continue
            seen.add(key)
            edges.append((i1, i2, rel_t, w, None))
    cur.executemany("INSERT OR IGNORE INTO edges VALUES (?,?,?,?,?)", edges)
    con.commit()

    n_nodes = cur.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
    n_cnt = cur.execute("SELECT COUNT(*) FROM nodes WHERE id LIKE 'cnt_%'").fetchone()[0]
    n_edges = cur.execute("SELECT COUNT(*) FROM edges").fetchone()[0]
    print(f"✓ P1 导入: cnt_ 新增 {len(new_nodes):,} 节点 / {len(edges):,} 边 · {time.time()-t0:.0f}s")
    print(f"  全库: {n_nodes:,} 节点 / {n_edges:,} 边 (cnt_ 层 {n_cnt:,})")
    con.close()

if __name__ == "__main__":
    main()
