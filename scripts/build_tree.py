# -*- coding: utf-8 -*-
"""build_tree.py — 生命之树数据管线 (v0.11)
从 atlas.db 的类型化生长边计算知识生长树 → public/data/tree.json

树的语义:
  子节点的"父" = 它从谁长出来:
    - X depends_on Y      → 父候选 Y (X 依赖 Y 才能出现)
    - X inspired_by Y     → 父候选 Y (X 受 Y 启发)
    - Y enables X         → 父候选 Y (Y 使能 X)
  主父 = 权重最高者(同分取年份更早/度更高), 破环: 上溯已含自身则换次优
  无类型父的节点 → 挂到其 part_of Field / Domain 分支根
  嫁接(grafts) = 其余父中"跨域"的那些 → 交叉生长的证据, 记录前 3 个
  叶尖(leaf) = 无子节点 → 知识的当前边界

运行: python scripts/build_tree.py  (写 public/data/tree.json + api/tree.json)
"""
import json, sqlite3, sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def main():
    con = sqlite3.connect("file:atlas.db?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    alive = {}   # id -> row
    for r in cur.execute("""SELECT id, type, zh, en, domain, born, degree FROM nodes
                            WHERE id NOT LIKE 'cn_%' AND id NOT LIKE 'cnt_%'
      AND (status IS NULL OR status != '剔除候选')"""):
        alive[r["id"]] = r
    # 域出生年 = 域内最早节点年
    dom_born = {}
    for r in cur.execute("""SELECT domain, MIN(born) AS b FROM nodes
                            WHERE id NOT LIKE 'cn_%' AND id NOT LIKE 'cnt_%' AND born IS NOT NULL
                            AND (status IS NULL OR status != '剔除候选') GROUP BY domain"""):
        dom_born[r["domain"]] = r["b"]

    # ---- 1) 父候选收集 ----
    PARENT_TYPES_SRC = ("depends_on", "inspired_by")   # src 是子
    cands = defaultdict(list)   # child_id -> [(w, parent_id)]
    for r in cur.execute("""SELECT e.src AS c, e.dst AS p, e.weight AS w FROM edges e
                            WHERE e.type IN ('depends_on','inspired_by')"""):
        if r["c"] in alive and r["p"] in alive and r["c"] != r["p"]:
            cands[r["c"]].append((r["w"], r["p"]))
    for r in cur.execute("""SELECT e.dst AS c, e.src AS p, e.weight AS w FROM edges e
                            WHERE e.type='enables'"""):
        if r["c"] in alive and r["p"] in alive and r["c"] != r["p"]:
            cands[r["c"]].append((r["w"], r["p"]))
    # part_of: 子 → Field/Domain (兜底父 + 结构父)
    partof = {}
    for r in cur.execute("""SELECT src, dst FROM edges WHERE type='part_of'"""):
        if r["src"] in alive and r["dst"] in alive:
            # 同一对可能多条, 保留任一; 子优先挂 Field 而非 Domain
            if r["src"] not in partof or alive[r["dst"]]["type"] == "Field":
                partof[r["src"]] = r["dst"]

    # ---- 2) 主父选择(破环) ----
    def pick_parent(cid):
        best, fallback = None, None
        cl = sorted(cands.get(cid, []), key=lambda t: (-t[0], -(alive[t[1]]["degree"] or 0)))
        # 年份约束: 有出生年时优先选更早的父(生长方向), 但不强制(有的父更晚=持续依赖)
        for w, pid in cl:
            if fallback is None:
                fallback = (w, pid)
            cb, pb = alive[cid]["born"], alive[pid]["born"]
            if cb is not None and pb is not None and pb >= cb:
                continue   # 父比子还新 → 只能当嫁接, 不当主干父
            # 破环: 沿已选父上溯
            seen, q = {cid}, pid
            ok = True
            while q is not None:
                if q in seen: ok = False; break
                seen.add(q)
                q = chosen.get(q, partof.get(q))
            if ok:
                return (w, pid)
        return fallback

    chosen = {}    # child -> parent (类型边主干)
    topo = sorted(alive.keys(), key=lambda i: (alive[i]["born"] is None, alive[i]["born"] or 0))
    for cid in topo:
        if cid in cands:
            r = pick_parent(cid)
            if r: chosen[cid] = r[1]
    # 兜底: part_of 挂 Field(不进 chosen 的"类型主干", 但作为树父)
    # 树父 = chosen 有则用, 否则 partof, 否则 None(根)

    def tree_parent(cid):
        if cid in chosen: return chosen[cid]
        return partof.get(cid)

    # ---- 3) 嫁接(跨域其余父) + 叶尖判定 ----
    children = defaultdict(list)
    for c, p in ((c, tree_parent(c)) for c in alive):
        if p: children[p].append(c)
    grafts = defaultdict(list)
    for cid, lst in cands.items():
        pdom = alive[tree_parent(cid)]["domain"] if tree_parent(cid) else alive[cid]["domain"]
        seen_pid = set()
        for w, pid in sorted(lst, key=lambda t: -t[0]):
            if pid == tree_parent(cid) or pid in seen_pid: continue
            seen_pid.add(pid)
            pd = alive[pid]["domain"]
            if pd != pdom or pd != alive[cid]["domain"]:
                grafts[cid].append((round(w, 2), pid))
            if len(grafts[cid]) >= 3: break

    # ---- 4) 输出(仅保留进树的节点: 有年份或结构节点) ----
    out_nodes = []
    dom_ids = {r["id"] for r in cur.execute("SELECT id FROM domains ORDER BY ord")}
    dom_order = [r["id"] for r in cur.execute("SELECT id FROM domains ORDER BY ord")]
    n_cross = 0
    for cid, row in alive.items():
        is_struct = row["type"] in ("Domain", "Field")
        if row["born"] is None and not is_struct and tree_parent(cid) is None:
            continue   # 无年份无父 → 不进树
        if row["born"] is None and not is_struct and cid not in children:
            # 有父无年份: 挂着但不定位(前端放父的年份+2) — 保留
            pass
        tp = tree_parent(cid)
        g = [{"id": pid, "zh": alive[pid]["zh"], "dom": alive[pid]["domain"], "w": w}
             for w, pid in grafts.get(cid, [])]
        if len({x["dom"] for x in g} | ({alive[tp]["domain"]} if tp else set())) >= 2:
            n_cross += 1
        born = row["born"]
        if born is None and row["id"] in dom_ids:
            born = dom_born.get(row["id"])   # 域根取域内最早年
        out_nodes.append({
            "id": cid, "zh": row["zh"], "t": row["type"], "dom": row["domain"],
            "y": born, "p": tp, "g": g, "leaf": len(children.get(cid, [])) == 0,
            "deg": row["degree"],
        })
    # 域不在 alive(被剔?) 的兜底: 从 domains 表补
    seen_ids = {n["id"] for n in out_nodes}
    for did in dom_order:
        if did not in seen_ids:
            zh = cur.execute("SELECT zh FROM domains WHERE id=?", (did,)).fetchone()
            out_nodes.append({"id": did, "zh": zh["zh"] if zh else did, "t": "Domain",
                              "dom": did, "y": dom_born.get(did), "p": None, "g": [],
                              "leaf": False, "deg": 0})
    data = {
        "meta": {"generated": __import__("datetime").date.today().isoformat(),
                 "nodes": len(out_nodes),
                 "cross": n_cross,
                 "roots": sum(1 for n in out_nodes if n["p"] is None and n["t"] != "Domain")},
        "domains": [{"id": r["id"], "zh": r["zh"]} for r in cur.execute("SELECT id,zh FROM domains ORDER BY ord")],
        "nodes": out_nodes,
    }
    out = ROOT / "public" / "data" / "tree.json"
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    (ROOT / "api").mkdir(exist_ok=True)
    (ROOT / "api" / "tree.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    kb = out.stat().st_size / 1024
    print(f"✓ 生命之树: {len(out_nodes)} 节点 · 交叉生长 {n_cross} · 根 {data['meta']['roots']} · {kb:.0f} KB")
    # 抽查
    for probe in ("智能手机", "数值天气预报", "神经网络", "AlphaFold", "大语言模型"):
        for n in out_nodes:
            if n["zh"] == probe:
                gp = " + ".join(x["zh"] + "@" + x["dom"].replace("dom_", "") for x in n["g"])
                pp = alive[n["p"]]["zh"] if n["p"] and n["p"] in alive else None
                print(f"  {probe}: 父={pp} · 嫁接=[{gp}] · leaf={n['leaf']}")
                break
    con.close()

if __name__ == "__main__":
    main()
