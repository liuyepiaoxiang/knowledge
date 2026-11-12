# -*- coding: utf-8 -*-
"""openalex_growth2.py — 生长曲线第二轮扩充 (v0.10)
按 OpenAlex concept ID 直取(绕过 search 的层位歧义: Law/Education 在 level 1 不在 0),
每个域加深到 2-4 个概念, 域级代表序列由前端取 works 最大者。
数据: api.openalex.org (CC0), mailto 进 polite pool
运行: python scripts/openalex_growth2.py
"""
import json, sqlite3, time, urllib.request

MAILTO = "terra-cognita-atlas@example.org"
API = "https://api.openalex.org/works"
HDRS = {"User-Agent": "TerraCognita/0.10"}

# (domain, concept_id, display_name) — ID 均已在 OpenAlex 上核实过 works 量级
CONCEPTS = [
    ("dom_law",   "C199539241", "Law"),
    ("dom_edu",   "C19417346",  "Pedagogy"),
    ("dom_edu",   "C145420912", "Mathematics education"),
    ("dom_cs",    "C154945302", "Artificial intelligence"),
    ("dom_cs",    "C199360897", "Programming language"),
    ("dom_cs",    "C124101348", "Data mining"),
    ("dom_physics","C62520636", "Quantum mechanics"),
    ("dom_physics","C120665830","Optics"),
    ("dom_bio",   "C54355233",  "Genetics"),
    ("dom_bio",   "C18903297",  "Ecology"),
    ("dom_med",   "C126322002", "Internal medicine"),
    ("dom_med",   "C141071460", "Surgery"),
    ("dom_chem",  "C178790620", "Organic chemistry"),
    ("dom_chem",  "C55493867",  "Biochemistry"),
    ("dom_form",  "C105795698", "Statistics"),
    ("dom_form",  "C2524010",   "Geometry"),
    ("dom_art",   "C153349607", "Visual arts"),
    ("dom_eng",   "C78519656",  "Mechanical engineering"),
    ("dom_eng",   "C159985019", "Composite material"),
    ("dom_earth", "C100970517", "Physical geography"),
    ("dom_earth", "C107826830", "Environmental resource management"),
    ("dom_hum",   "C15708023",  "Humanities"),
    ("dom_hum",   "C41895202",  "Linguistics"),
    ("dom_soc",   "C118552586", "Psychiatry"),
    ("dom_econ",  "C139719470", "Macroeconomics"),
    ("dom_econ",  "C138921699", "Political economy"),
    ("dom_agri",  "C59822182",  "Botany"),
    ("dom_art",   "C46312422",  "Communication"),
]

def main():
    con = sqlite3.connect("atlas.db")
    cur = con.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS growth_data (
        domain TEXT NOT NULL, concept TEXT NOT NULL,
        year INTEGER NOT NULL, works INTEGER NOT NULL,
        PRIMARY KEY (domain, concept, year))""")
    total = len(CONCEPTS)
    ok = fail = 0
    for i, (dom, cid, cname) in enumerate(CONCEPTS, 1):
        try:
            url = f"{API}?filter=concepts.id:{cid}&group_by=publication_year&mailto={MAILTO}"
            req = urllib.request.Request(url, headers=HDRS)
            g = json.loads(urllib.request.urlopen(req, timeout=30).read())
            rows = []
            for grp in g.get("group_by", []):
                try:
                    y = int(grp["key"])
                except (ValueError, TypeError):
                    continue
                if 1900 <= y <= 2026:
                    rows.append((dom, cname, y, grp["count"]))
            cur.executemany("INSERT OR REPLACE INTO growth_data VALUES (?,?,?,?)", rows)
            con.commit()
            peak = max(rows, key=lambda r: r[3]) if rows else None
            print(f"[{i}/{total}] {cname} → {dom}: {len(rows)} 年份" +
                  (f", 峰值 {peak[3]:,} @ {peak[2]}" if peak else ""), flush=True)
            ok += 1
            time.sleep(1.2)
        except Exception as e:
            print(f"[{i}/{total}] ❌ {cname}: {e}", flush=True)
            fail += 1
            time.sleep(3)
    n = cur.execute("SELECT COUNT(*) FROM growth_data").fetchone()[0]
    nd = cur.execute("SELECT COUNT(DISTINCT domain) FROM growth_data").fetchone()[0]
    print(f"✓ 第二轮入库: 成功 {ok} 失败 {fail}; 总计 {n} 条 / {nd} 域")
    con.close()

if __name__ == "__main__":
    main()
