# -*- coding: utf-8 -*-
"""semantic_batch3.py — 共现边语义分诊第三轮 (2026-11-13)

对象: 核心×核心剩余 relates_to 共现边, 按端点类型×域分型:
  R1 结构×结构跨域 (Domain/Field/Topic × 异域同类)  → 全删 (wiki 共现噪声)
  R2 混合跨域 (结构×内容, 异域)                     → 全删, 白名单升级见 UPGRADES
  R3 内容×内容 (Concept/Tech/...)                   → 逐条判: DROP见 CONTENT_DROP, 升级见 UPGRADES
  其余 (同域结构对 217 / 混合同域 327 / 保留的内容对) → 保留 relates_to
运行: python scripts/semantic_batch3.py [--dry]
"""
import sqlite3, sys, datetime

UPGRADES = [
    # 内容×内容跨域
    ("1929华尔街股灾", "大萧条", "enables", 0.75),
    ("半导体掺杂工艺", "半导体", "depends_on", 0.7),
    ("贝叶斯深度学习", "神经网络", "depends_on", 0.7),
    ("结构解析算法", "算法", "depends_on", 0.6),
    ("古DNA", "基因", "depends_on", 0.7),
    ("算法推荐", "算法", "depends_on", 0.85),
    ("数字人文基础设施", "数字人文", "depends_on", 0.6),
    ("催化反应器设计", "催化", "depends_on", 0.75),
    ("质量管理数字化", "质量管理", "depends_on", 0.6),
    ("平台治理", "算法", "depends_on", 0.6),
    ("可计算性理论", "哥德尔不完备定理", "inspired_by", 0.8),
    # 混合跨域白名单 (学科工具跨域应用)
    ("黎曼流形", "广义相对论", "applied_in", 0.6),
    ("放射化学", "放射性", "depends_on", 0.7),
    ("化学热力学", "热力学", "applied_in", 0.7),
    ("统计热力学", "热力学", "applied_in", 0.6),
    ("化工热力学", "热力学", "applied_in", 0.7),
    ("酶与催化", "催化", "depends_on", 0.7),
    ("发酵工程", "发酵", "depends_on", 0.75),
    ("逻辑门与数字电路", "布尔代数", "depends_on", 0.8),
    ("投资组合理论", "数学", "depends_on", 0.6),
    ("疫苗流行病学", "疫苗", "depends_on", 0.7),
    ("科技考古", "同位素", "depends_on", 0.6),
    ("文艺复兴绘画", "文艺复兴", "part_of", 0.7),
    ("发酵食品工艺", "发酵", "depends_on", 0.7),
    # 内容×内容同域
    ("第一次世界气候大会", "气候变化", "marks", 0.6),
    ("第一台通用电子计算机", "电子计算机", "marks", 0.7),
    ("深度学习三巨头获图灵奖", "神经网络", "marks", 0.6),
    ("光合作用机制阐明", "光合作用", "marks", 0.7),
    ("人类微生物组计划", "微生物组", "marks", 0.6),
    ("国际水稻研究所成立", "绿色革命", "marks", 0.6),
    ("人类基因组测序完成", "基因", "marks", 0.7),
    ("班廷", "胰岛素用于糖尿病", "did", 0.8),
    ("博洛格", "诺曼博洛格赴墨西哥", "did", 0.8),
    ("涂尔干", "涂尔干《自杀论》", "did", 0.85),
    ("毕加索", "毕加索《格尔尼卡》", "did", 0.85),
    ("毕加索", "立体主义", "did", 0.8),
    ("洪堡", "洪堡大学创立", "did", 0.7),
    ("特斯拉", "交流电系统胜出", "did", 0.85),
    ("卡尔文", "光合作用机制阐明", "did", 0.8),
    ("随机图论", "图论", "refines", 0.6),
    ("磁共振成像物理", "磁共振成像", "explains", 0.7),
    ("化学平衡常数", "化学平衡", "formalizes", 0.6),
    ("在线算法", "算法", "part_of", 0.6),
    ("基因组学", "基因", "depends_on", 0.6),
    ("基因敲除", "基因", "depends_on", 0.7),
    ("连锁分析", "基因", "depends_on", 0.7),
    ("抗体多样性产生", "抗体", "explains", 0.7),
    ("风险投资条款", "风险投资", "part_of", 0.6),
    ("建设项目管理", "项目管理", "applied_in", 0.6),
    ("工业机器人", "工业机器人运动学", "depends_on", 0.6),
    ("核退役", "核电站", "part_of", 0.6),
    ("农业", "粮食安全", "raises", 0.5),
]

CONTENT_DROP = [
    "液晶",  # 液晶 hub: 与铁路/文字/算法/微处理器/飞机/电子游戏/电影/汽车/集成电路 9 条全是 wiki 共现
    ("以太网标准化", "以太网标准化", "以太"),  # 名称碰撞
]

def resolve(cur, zh):
    r = cur.execute("SELECT id FROM nodes WHERE zh=?", (zh,)).fetchone()
    return r[0] if r else None

def main():
    dry = "--dry" in sys.argv
    con = sqlite3.connect("atlas.db")
    con.row_factory = sqlite3.Row
    cur = con.cursor()
    rows = cur.execute('''
        SELECT e.rowid, a.zh AS z1, a.type AS t1, a.domain AS dm1,
               b.zh AS z2, b.type AS t2, b.domain AS dm2
        FROM edges e JOIN nodes a ON e.src=a.id JOIN nodes b ON e.dst=b.id
        WHERE e.type='relates_to' AND a.id NOT LIKE 'cn_%' AND b.id NOT LIKE 'cn_%'
          AND (a.status IS NULL OR a.status != '剔除候选')
          AND (b.status IS NULL OR b.status != '剔除候选')''').fetchall()
    STRUCT = {"Domain", "Field", "Topic"}
    upgrade_pairs = {tuple(sorted((u[0], u[1]))) for u in UPGRADES}
    content_drops = {("铁路", "液晶"), ("文字", "液晶"), ("算法", "液晶"), ("微处理器", "液晶"),
                     ("飞机", "液晶"), ("电子游戏", "液晶"), ("电影", "液晶"), ("汽车", "液晶"),
                     ("集成电路", "液晶"), ("半导体", "液晶"),
                     ("以太网标准化", "以太"), ("材料基因组计划", "基因"), ("温室气体清单", "温室"),
                     ("城市规划", "铁路"), ("WTO与多边贸易体系", "集装箱运输"),
                     ("联合国海洋法公约", "大宪章"), ("生态系统多样性", "基因"),
                     ("自行车", "奥林匹克运动会"), ("板块构造理论", "板块构造"),
                     ("新教伦理与资本主义", "政治经济学批判(资本论)")}
    drop_rowids, kept = [], 0
    for r in rows:
        key = tuple(sorted((r["z1"], r["z2"])))
        struct1, struct2 = r["t1"] in STRUCT, r["t2"] in STRUCT
        cross = r["dm1"] != r["dm2"]
        if struct1 and struct2 and cross:
            drop_rowids.append(r["rowid"])          # R1
        elif struct1 != struct2 and cross and key not in upgrade_pairs:
            drop_rowids.append(r["rowid"])          # R2 (白名单外)
        elif not struct1 and not struct2 and key in content_drops and key not in upgrade_pairs:
            drop_rowids.append(r["rowid"])          # R3 判删
        else:
            kept += 1
    print(f"分型: 删 {len(drop_rowids)} · 保留 {kept} · 升级 {len(UPGRADES)}")
    if dry:
        for u in UPGRADES: print("  升级:", *u)
        return

    cur.executemany("DELETE FROM edges WHERE rowid=?", [(i,) for i in drop_rowids])
    applied = skipped = 0
    for zh1, zh2, typ, w in UPGRADES:
        i1, i2 = resolve(cur, zh1), resolve(cur, zh2)
        if not i1 or not i2:
            print("  未解析:", zh1, zh2); skipped += 1; continue
        hit = cur.execute("""SELECT rowid FROM edges WHERE type='relates_to'
            AND ((src=? AND dst=?) OR (src=? AND dst=?))""", (i1, i2, i2, i1)).fetchone()
        if hit:
            cur.execute("DELETE FROM edges WHERE rowid=?", (hit[0],))
        if cur.execute("""SELECT 1 FROM edges WHERE type=?
            AND ((src=? AND dst=?) OR (src=? AND dst=?))""", (typ, i1, i2, i2, i1)).fetchone():
            skipped += 1; continue
        cur.execute("INSERT INTO edges VALUES (?,?,?,?,?)", (i1, i2, typ, w, None))
        applied += 1
    cur.execute("""
        UPDATE nodes SET degree = (
            (SELECT COUNT(*) FROM edges e WHERE e.src = nodes.id) +
            (SELECT COUNT(*) FROM edges e WHERE e.dst = nodes.id))""")
    cur.executemany("INSERT OR REPLACE INTO meta VALUES (?,?)", [
        ("semantic_batch3_dropped", str(len(drop_rowids))),
        ("semantic_batch3_typed", str(applied)),
        ("semantic_batch3_date", datetime.date.today().isoformat())])
    con.commit()
    print(f"✓ 语义分诊三: 删 {len(drop_rowids)} · 类型化 {applied} · 跳过 {skipped}")
    print(f"  库内: {cur.execute('SELECT COUNT(*) FROM nodes').fetchone()[0]} 节点 / "
          f"{cur.execute('SELECT COUNT(*) FROM edges').fetchone()[0]} 边")
    con.close()

if __name__ == "__main__":
    main()
