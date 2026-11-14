# -*- coding: utf-8 -*-
"""build_texture.py v3 — 百万纹理层搜索索引 + 分桶邻域子图 + 核心↔纹理桥接 (2026-11-14)
idx.json:        [[zh, id, deg, bucket], ...] 度>=30 cnt_ 节点(搜索框懒加载)
tex_{NN}.json:   256 桶, 桶=md5(id)%256; 边按端点各存其桶 → 任一节点完整一跳邻域
桥接:            data/corpus/bridge_map.json [cnt_id, core_id, dom] —
                 · 桥接边(cnt→核心 relates_to)入桶 → 前端漫游可跨入策展核心层
                 · 桥接节点域改为核心域 → 星图静态落位到对应大陆环带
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
    bridge = []
    bp = ROOT / "data" / "corpus" / "bridge_map.json"
    if bp.exists():
        bridge = json.loads(bp.read_text(encoding="utf-8"))
    bridge_dom = {b[0]: b[2] for b in bridge}
    print(f"桥接映射: {len(bridge)}")

    con = sqlite3.connect("file:atlas.db?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    nodes = cur.execute(
        "SELECT id, zh, type, domain, degree FROM nodes WHERE degree >= ? AND id GLOB 'cnt_*'",
        (MIN_DEG,)).fetchall()
    keep = {r["id"]: r for r in nodes}
    print(f"度>={MIN_DEG} cnt_ 节点: {len(nodes):,}")

    out = ROOT / "public" / "data"
    out.mkdir(parents=True, exist_ok=True)
    idx = [[r["zh"], r["id"], r["degree"], bucket_of(r["id"])] for r in nodes]
    (out / "idx.json").write_text(json.dumps(idx, ensure_ascii=False, separators=(",", ":")),
                                  encoding="utf-8")

    bn: list[dict] = [{"n": {}, "e": []} for _ in range(BUCKETS)]
    n_e = n_bridge = 0
    # 命中集高达 1130 万行时, 索引范围扫(每行回表寻址)反而远慢于顺序全表扫:
    # 前缀 +e.src 禁用索引强制 SCAN; 'cn_' < x < 'cnt' 精确排除 cn_ 层(通配符陷阱规避)
    for r in cur.execute("""SELECT e.src, e.dst, e.type, e.weight FROM edges e
                            WHERE +e.src LIKE 'cnt%'
                              AND NOT (e.dst >= 'cn_' AND e.dst < 'cnt')"""):
        s, d = r["src"], r["dst"]
        if not s.startswith("cnt_"):
            continue
        row = [s, d, r["type"], r["weight"]]
        if d.startswith("cnt_"):
            if s not in keep or d not in keep:
                continue
            bs, bd = bucket_of(s), bucket_of(d)
            bn[bs]["e"].append(row)
            if bd != bs: bn[bd]["e"].append(row)
            n_e += 1
        else:
            if s not in keep:
                continue                      # 桥接的 cnt 端需在子图
            bn[bucket_of(s)]["e"].append(row)
            n_bridge += 1
    print(f"子图内边(单份): {n_e:,} · 桥接边入桶: {n_bridge} ({time.time()-t0:.0f}s)")

    # 节点记录: 桥接命中 → 落位核心域
    for nid, r in keep.items():
        b = bn[bucket_of(nid)]
        b["n"][nid] = [r["zh"], r["type"], bridge_dom.get(nid, r["domain"]), r["degree"]]
    total_kb = 0
    for i, b in enumerate(bn):
        # 桶内边端点的最小记录(仅 cnt 子图端点; 核心端点由前端 core.json 提供)
        for e in b["e"]:
            for nid in (e[0], e[1]):
                if nid in keep and nid not in b["n"]:
                    r = keep[nid]
                    b["n"][nid] = [r["zh"], r["type"], bridge_dom.get(nid, r["domain"]), r["degree"]]
        p = out / f"tex_{i:02d}.json"
        p.write_text(json.dumps(b, ensure_ascii=False, separators=(",", ":")),
                     encoding="utf-8")
        total_kb += p.stat().st_size / 1024
    print(f"✓ {BUCKETS} 桶写入, 平均 {total_kb/BUCKETS/1024:.1f} MB/桶, 总 {total_kb/1024:.0f} MB ({time.time()-t0:.0f}s)")
    con.close()

if __name__ == "__main__":
    main()
