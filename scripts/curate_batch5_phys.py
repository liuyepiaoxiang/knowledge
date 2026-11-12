# -*- coding: utf-8 -*-
"""curate_batch5_phys.py — 第五批 LLM 辅助批量策展·物理学域 (2026-11-13)

对象: dom_physics 55 条 C 级(维基提取残留为主)
判据与前三批同: 重复/年份条目/地名/大学机构/泛概念/消歧义 → 剔除(化石);
                真实里程碑与未覆盖概念 → 复核 B 并修正字段。
运行: python scripts/curate_batch5_phys.py [--dry]
"""
import subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

PROMOTE = [
    # (id, born, en, one_liner) — None 表示不修正该字段
    ("c_photovoltaic", 1839, "Photovoltaic effect", None),
    ("c_stimulated_emission", 1917, "Stimulated emission", None),
    ("c_em_induction", 1831, "Electromagnetic induction", None),
    ("x_545fd6730a", 1998, "Dark energy", "驱动宇宙加速膨胀的未知组分, 与暗物质合占宇宙质能约 95%"),
    ("x_3cec19c6f9", 1964, "Higgs mechanism prediction", "希格斯等三人预言规范玻色子质量的起源机制"),
    ("x_5b4ee9c7c6", 1932, "Discovery of the positron", "安德森在宇宙线径迹中发现第一个反物质粒子"),
]

REJECT = [
    # 年份/月份条目 (12)
    "w_8069ec8f98", "w_53df2198bf", "w_5ec901e4cf", "w_e047fdfc54", "w_7b0b93c2e2",
    "w_07144f45ee", "w_151781e87c", "w_2bbccbc713", "w_dfce374fc8", "w_9b1894df7b",
    "w_230a296a7d", "w_5eaa92a3b1",
    # 大学研究机构 (10) — 知识/技术地图不收机构实体
    "w_0278b48721", "w_543440df7a", "w_88d82d95a4", "w_8365037da8", "w_7f1f81d35d",
    "w_4af12268f0", "w_f68f56db03", "w_e0dec4c437", "w_58810ae49d", "w_31da667712",
    # 地名 (3)
    "w_63a6bb521a", "w_9b73bd33ac", "w_b369c9a116",
    # 与既有 A/B 级节点重复 (9)
    "w_022299f177",   # 大爆炸 → t_bigbang 大爆炸理论
    "w_1c00b55e6c",   # 暗物质 → Problem 暗物质与暗能量
    "w_d2aa6b6381",   # 廣義相對論 → 广义相对论 (A)
    "w_fa913fb181",   # 相对论 → 狭义+广义 (A) 已拆分
    "w_ad6a23efb7",   # 光学 → 光学与光子学 (Field B)
    "w_6d020f8e10",   # 力学 → 经典力学 (Field B)
    "w_7e84dd1cb3",   # 标准模型 → 粒子物理标准模型
    "w_4a96ce2c54",   # 現代物理學 → 现代物理 (B)
    "w_837395e341",   # 艾萨克·牛顿 → 牛顿 (Person A)
    # 语义粒度/类型不当 (4)
    "x_01da68245e",   # 强子对撞发现新粒子 → 希格斯玻色子发现 (Event A) 的细节重复
    "x_0e98e0fec5",   # 熵增原理 → 热力学第二定律 (Proposition A)
    "w_19fcb9eb25",   # 时间 → 泛概念
    "w_c515f3385e",   # 编号 → 泛概念
    # 泛概念/机构/奖项/人名消歧义 (16)
    "w_986a5b4bf2", "w_d600d33a2f", "w_18648da4d3", "w_0220d3a75e", "w_4f5df662e2",
    "w_4a08650ad5", "w_cae5b64b6b", "w_c83e30b30d", "w_a2b1b55ee8", "w_9298b0e194",
    "w_f90a76ca3a",
]

def main():
    dry = "--dry" in sys.argv
    ok = 0
    for nid, born, en, one in PROMOTE:
        cmd = ["python", "scripts/curate.py", "promote", nid]
        if dry:
            print("DRY promote", nid); continue
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if r.returncode == 0: ok += 1
        else: print("promote 失败", nid, r.stdout[-200:], r.stderr[-200:])
    # 字段修正
    import sqlite3, datetime
    if not dry:
        con = sqlite3.connect(ROOT / "atlas.db")
        cur = con.cursor()
        for nid, born, en, one in PROMOTE:
            sets, args = [], []
            if born: sets.append("born=?"); args.append(born)
            if en: sets.append("en=?"); args.append(en)
            if one: sets.append("one_liner=?"); args.append(one)
            if sets:
                cur.execute(f"UPDATE nodes SET {', '.join(sets)} WHERE id=?", (*args, nid))
        cur.execute("INSERT OR REPLACE INTO meta VALUES (?,?)",
                    ("curate_batch5", datetime.date.today().isoformat()))
        con.commit()
        con.close()
    rej = 0
    for nid in REJECT:
        if dry:
            print("DRY reject", nid); continue
        r = subprocess.run(["python", "scripts/curate.py", "reject", nid],
                           cwd=ROOT, capture_output=True, text=True)
        if r.returncode == 0: rej += 1
        else: print("reject 失败", nid, r.stdout[-200:], r.stderr[-200:])
    print(f"✓ 物理域 batch5: 复核 {ok} · 剔除 {rej} (共 {len(PROMOTE)+len(REJECT)} 条)")

if __name__ == "__main__":
    main()
