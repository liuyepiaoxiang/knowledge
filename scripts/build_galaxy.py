# -*- coding: utf-8 -*-
"""build_galaxy.py — 232 万节点离线烘焙成 GPU 粒子包 (2026-11-15)
galaxy.bin:      每节点 12 字节 = x,y,z (int16 @0) + born (uint16 @6, 年+8000, 无=65535)
                 + r,g,b (uint8 @8) + 1B pad — 偏移/stride 均为类型大小倍数(WebGL1 硬约束)
galaxy_meta.json: 17 域扇区标签锚点(世界坐标) + 计数
galaxy_pick.bin: 可拾取子集(核心+cn_+度>=30 cnt_) 的 pickIdx→节点id 映射,
                 pickIdx 编码进顶点色后的拾取渲染, 供点击反查
布局(确定性, 无力模拟):
  核心+cn_: 17 域方位扇区盘(与星图同序), y=出生年归一(时间成为高度)
  cnt_:     按度分带的同心壳(度越高越靠内), 黄金角螺旋散布
运行: python scripts/build_galaxy.py
"""
import hashlib, json, struct, sqlite3, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORLD = 16000          # int16 半幅

TYPE_HEX = {
    "Domain": (255,209,102), "Field": (255,158,100), "Topic": (255,217,160),
    "Concept": (137,221,255), "Theory": (130,170,255), "Proposition": (127,219,202),
    "Method": (199,146,234), "Skill": (255,107,129), "Technology": (95,214,138),
    "Process": (78,205,196), "Material": (195,232,141), "Instrument": (89,194,255),
    "Product": (245,230,99), "Problem": (255,83,112), "Dataset": (210,168,255),
    "Controversy": (224,64,251), "Person": (230,225,207), "Event": (255,255,255),
}

def main():
    t0 = time.time()
    con = sqlite3.connect("file:atlas.db?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    DOM_ZH = {r["id"]: r["zh"] for r in cur.execute("SELECT id, zh FROM domains")}
    doms = [r["id"] for r in cur.execute("SELECT id FROM domains ORDER BY ord")]
    dom_az = {d: i / len(doms) * 2 * 3.14159265 for i, d in enumerate(doms)}
    GA = 2.399963229728653   # 黄金角

    pos_col = []             # (x,y,z,r,g,b)
    born_col = []            # 出生年(与 pos_col 同序; None=无年份)
    pick_ids = []            # pickIdx -> node id (可拾取子集)
    pick_pos = bytearray()   # 可拾取子集世界坐标(与 pick_ids 同序)
    n_core = n_cn = n_cnt = 0

    # ---- 核心层 + cn_ 层: 域扇区盘, 高度=出生年 ----
    core_rows = cur.execute("""SELECT id, type, domain, born, degree FROM nodes
        WHERE id GLOB 'cnt_*' = 0 AND (status IS NULL OR status != '剔除候选')""").fetchall()
    # 上面 GLOB=0 语法不成立 → 改两条查询
    core_rows = cur.execute("""SELECT id, type, domain, born, degree FROM nodes
        WHERE id NOT GLOB 'cnt_*' AND (status IS NULL OR status != '剔除候选')""").fetchall()
    per_dom = {}
    for r in core_rows:
        per_dom.setdefault(r["domain"] if r["domain"] else "dom_extern", []).append(r)
    for dom, rows in per_dom.items():
        rows.sort(key=lambda r: -(r["degree"] or 0))
        az = dom_az.get(dom, dom_az.get("dom_extern", 0))
        span = 2 * 3.14159265 / len(doms) * 0.86
        for i, r in enumerate(rows):
            rr = 520 + 1500 * ((i / max(1, len(rows) - 1)) ** 0.62)
            th = az - span / 2 + span * ((i * GA) % 1.0)
            y = ((r["born"] if r["born"] is not None else 1900) + 8000) / 2826 * 5200 - 3600
            x, z = rr * __import__("math").cos(th), rr * __import__("math").sin(th)
            c = TYPE_HEX.get(r["type"], (255, 217, 160))
            if r["id"].startswith("cn_"):
                c = tuple(int(v * 0.55) for v in c)
                n_cn += 1
            else:
                n_core += 1
            pos_col.append((x, y, z, *c))
            born_col.append(r["born"])
            pick_ids.append(r["id"])
            pick_pos += struct.pack("<fff", x, y, z)

    # ---- cnt_ 层: 度分带同心壳 ----
    bands = [(300, 99999, 2100, 3400, 255), (120, 300, 3400, 4600, 200),
             (50, 120, 4600, 5800, 150), (30, 50, 5800, 7000, 110),
             (0, 30, 7000, 8600, 70)]   # deg_min, deg_max, r0, r1, 亮度
    band_rows = {b[:2]: [] for b in bands}
    for r in cur.execute("SELECT id, degree FROM nodes WHERE id GLOB 'cnt_*'"):
        for b in bands:
            if b[0] <= r["degree"] < b[1]:
                band_rows[b[:2]].append(r)
                break
    import math
    for b in bands:
        rows = band_rows[b[:2]]
        r0, r1, bright = b[2], b[3], b[4]
        for i, r in enumerate(rows):
            th = i * GA
            rr = r0 + (r1 - r0) * ((i * 0.6180339887) % 1.0)
            y = 800 * math.sin(i * 12.9898) * 0.18
            # 度越高越亮的青白 ramp
            t = min(1.0, (r["degree"] or 1) / 400)
            col = (int(140 + 115 * t), int(190 + 65 * t * bright / 255), 255)
            px, pz = rr * math.cos(th), rr * math.sin(th)
            pos_col.append((px, y, pz, *col))
            born_col.append(None)          # 纹理层无年份: 年代过滤恒显(暗), 渐变里给雾色
            n_cnt += 1
            if r["degree"] >= 30:
                pick_ids.append(r["id"])
                pick_pos += struct.pack("<fff", px, y, pz)

    # ---- 二进制打包 ----
    out = ROOT / "public" / "data"
    out.mkdir(parents=True, exist_ok=True)
    buf = bytearray()
    scale = WORLD / 9000.0
    for i, (x, y, z, r, g, b) in enumerate(pos_col):
        sx = max(-32767, min(32767, int(x * scale)))
        sy = max(-32767, min(32767, int(y * scale)))
        sz = max(-32767, min(32767, int(z * scale)))
        born16 = 65535 if born_col[i] is None else max(0, min(65534, born_col[i] + 8000))
        buf += struct.pack("<hhhHBBBx", sx, sy, sz, born16, r, g, b)
    (out / "galaxy.bin").write_bytes(bytes(buf))
    (out / "galaxy_pick.json").write_text(
        json.dumps(pick_ids, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "galaxy_pick.bin").write_bytes(bytes(pick_pos))
    # 域扇区标签锚点(世界坐标): 半径 2200 处的扇区中心, 高度=该域最新节点年高度
    import math as _m
    anchors = []
    for d, rows2 in per_dom.items():
        az = dom_az.get(d, 0)
        x0 = 2200 * _m.cos(az); z0 = 2200 * _m.sin(az)
        ys = [((r2["born"] if r2["born"] is not None else 1900) + 8000) / 2826 * 5200 - 3600 for r2 in rows2]
        SC = WORLD / 9000.0
        ys2 = sorted(ys)
        ymed = ys2[len(ys2) // 2] if ys2 else 0    # 中位高度: 典型可见带, 不追最高年
        anchors.append({"dom": d, "zh": DOM_ZH.get(d, d), "n": len(rows2),
                        "x": round(x0 * SC, 1), "y": round(ymed * SC, 1), "z": round(z0 * SC, 1)})
    (out / "galaxy_meta.json").write_text(json.dumps(anchors, ensure_ascii=False), encoding="utf-8")
    kb = (out / "galaxy.bin").stat().st_size / 1048576
    pk = (out / "galaxy_pick.json").stat().st_size / 1048576
    print(f"✓ 星系包: {len(pos_col):,} 粒子 ({n_core:,} 核心 + {n_cn:,} zh纹理 + {n_cnt:,} 全语言) · "
          f"galaxy.bin {kb:.1f} MB · pick {pk:.1f} MB ({len(pick_ids):,} 可拾取) · {time.time()-t0:.0f}s")
    con.close()

if __name__ == "__main__":
    main()
