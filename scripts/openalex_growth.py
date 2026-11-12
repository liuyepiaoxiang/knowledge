# -*- coding: utf-8 -*-
"""openalex_growth.py — OpenAlex 真实生长曲线导入
拉取各域对应 OpenAlex 概念的按年论文量 → atlas.db.growth_data
数据: api.openalex.org (CC0), 加 mailto 进 polite pool
运行: python scripts/openalex_growth.py
"""
import json, sqlite3, time, urllib.request, urllib.parse

MAILTO = "terra-cognita-atlas@example.org"
API = "https://api.openalex.org"

# 本项目域 → OpenAlex concept (display_name, level)
# level-0 的 19 个 + 部分 level-1 加密
DOMAIN_MAP = {
    "dom_form":   [("Mathematics", 0)],
    "dom_physics":[("Physics", 0)],
    "dom_chem":   [("Chemistry", 0)],
    "dom_earth":  [("Environmental science", 0), ("Geology", 1)],
    "dom_eng":    [("Engineering", 0), ("Materials science", 0)],
    "dom_cs":     [("Computer science", 0)],
    "dom_bio":    [("Biology", 0)],
    "dom_med":    [("Medicine", 0)],
    "dom_agri":   [("Agricultural science", 1), ("Agronomy", 1)],
    "dom_soc":    [("Sociology", 0), ("Psychology", 0), ("Political science", 0)],
    "dom_hum":    [("History", 0), ("Philosophy", 0), ("Linguistics", 0)],
    "dom_art":    [("Art", 0)],
    "dom_law":    [("Law", 0)],
    "dom_econ":   [("Economics", 0), ("Business", 0)],
    "dom_edu":    [("Education", 0)],
    "dom_prac":   [],   # 无直接对应
}

def fetch(url):
    req = urllib.request.Request(url + ("&" if "?" in url else "?") + "mailto=" + MAILTO,
                                 headers={"User-Agent": "TerraCognita/0.9"})
    return json.loads(urllib.request.urlopen(req, timeout=30).read())

def main():
    con = sqlite3.connect("atlas.db")
    cur = con.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS growth_data (
        domain TEXT NOT NULL, concept TEXT NOT NULL,
        year INTEGER NOT NULL, works INTEGER NOT NULL,
        PRIMARY KEY (domain, concept, year))""")

    total = sum(len(v) for v in DOMAIN_MAP.values())
    done = 0
    for dom, concepts in DOMAIN_MAP.items():
        if not concepts:
            print(f"[跳过] {dom} 无映射概念")
            continue
        for cname, lvl in concepts:
            done += 1
            try:
                # 先查概念 ID
                c = fetch(f"{API}/concepts?filter=display_name.search:{urllib.parse.quote(cname)},level:{lvl}&per-page=1&select=id,display_name")
                if not c["results"]:
                    print(f"[{done}/{total}] 未找到: {cname}")
                    continue
                cid = c["results"][0]["id"].rsplit("/", 1)[-1]
                real = c["results"][0]["display_name"]
                # 拉按年论文量
                g = fetch(f"{API}/works?filter=concepts.id:{cid}&group_by=publication_year")
                rows = []
                for grp in g.get("group_by", []):
                    try:
                        y = int(grp["key"])
                    except (ValueError, TypeError):
                        continue
                    if 1900 <= y <= 2026:
                        rows.append((dom, real, y, grp["count"]))
                cur.executemany("INSERT OR REPLACE INTO growth_data VALUES (?,?,?,?)", rows)
                con.commit()
                peak = max(rows, key=lambda r: r[3]) if rows else None
                print(f"[{done}/{total}] {real} → {dom}: {len(rows)} 年份" +
                      (f", 峰值 {peak[3]:,} @ {peak[2]}" if peak else ""), flush=True)
                time.sleep(1.2)
            except Exception as e:
                print(f"[{done}/{total}] ❌ {cname}: {e}", flush=True)
                time.sleep(3)

    n = cur.execute("SELECT COUNT(*) FROM growth_data").fetchone()[0]
    print(f"✓ 生长数据入库: {n} 条 (域×概念×年份)")
    con.close()

if __name__ == "__main__":
    main()
