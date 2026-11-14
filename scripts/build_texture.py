# -*- coding: utf-8 -*-
"""build_texture.py v2 — 百万纹理层搜索索引 + 分桶邻域子图 (P2, 2026-11-14)
idx.json:        [[zh, id, deg], ...] 度>=30 cnt_ 节点(搜索框懒加载)
tex_{NN}.json:   256 桶, 桶=节点id哈希; 每条边存两端点各自桶中 →
                 点击任一命中只拉一个桶即得完整一跳邻域
运行: python scripts/build_texture.py
"""
import hashlib, json, sqlite3, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MIN_DEG = 30
BUCKETS = 256

def bucket_of(nid: str) -> int:
    return int(hashlib.md5(nid.encode()).hexdigest()[:6], 16) % BUCKETS

def main():
    t0 = time.time()
    con = sqlite3.connect("file:atlas.db?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    nodes = cur.execute(
        "SELECT id, zh, type, domain, degree FROM nodes WHERE degree >= ? AND id LIKE 'cnt_%'",
        (MIN_DEG,)).fetchall()
    keep = {r["id"]: r for r in nodes}
    print(f"度>={MIN_DEG} cnt_ 节点: {len(nodes):,}")

    out = ROOT / "public" / "data"
    out.mkdir(parents=True, exist_ok=True)
    idx = [[r["zh"], r["id"], r["degree"], bucket_of(r["id"])] for r in nodes]
    (out / "idx.json").write_text(json.dumps(idx, ensure_ascii=False, separators=(",", ":")),
                                  encoding="utf-8")

    # 桶骨架: 每桶 {n: {id: [zh, t, dom, deg]}, e: [[src,dst,type,w],...]}
    bn: list[dict] = [{"n": {}, "e": []} for _ in range(BUCKETS)]
    n_edges = 0
    for r in cur.execute("""SELECT e.src, e.dst, e.type, e.weight FROM edges e
                            WHERE e.src LIKE 'cnt_%' AND e.dst LIKE 'cnt_%'"""):
        s, d = r["src"], r["dst"]
        rs, rd = keep.get(s), keep.get(d)
        if rs is None or rd is None:
            continue
        n_edges += 1
        row = [s, d, r["type"], r["weight"]]
        bn[bucket_of(s)]["e"].append(row)
        if bucket_of(d) != bucket_of(s):
            bn[bucket_of(d)]["e"].append(row)
    print(f"子图内边(单份): {n_edges:,} ({time.time()-t0:.0f}s)")

    # 节点记录放进「该节点自己的桶」; 同时给每个桶补齐其边端点的最小记录
    for nid, r in keep.items():
        b = bn[bucket_of(nid)]
        b["n"][nid] = [r["zh"], r["type"], r["domain"], r["degree"]]
    total_kb = 0
    for i, b in enumerate(bn):
        for e in b["e"]:
            for nid in (e[0], e[1]):
                if nid not in b["n"]:
                    r = keep[nid]
                    b["n"][nid] = [r["zh"], r["type"], r["domain"], r["degree"]]
        p = out / f"tex_{i:02d}.json"
        p.write_text(json.dumps(b, ensure_ascii=False, separators=(",", ":")),
                     encoding="utf-8")
        total_kb += p.stat().st_size / 1024
    print(f"✓ {BUCKETS} 桶写入, 平均 {total_kb/BUCKETS/1024:.1f} MB/桶, 总 {total_kb/1024:.0f} MB ({time.time()-t0:.0f}s)")
    # 旧的整包删除
    big = out / "texture.json"
    if big.exists():
        big.unlink()
        print("已删除 v1 整包 texture.json")
    con.close()

if __name__ == "__main__":
    main()
