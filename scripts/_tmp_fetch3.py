
import sqlite3
con = sqlite3.connect('../atlas.db'); con.row_factory = sqlite3.Row
for dom in ['dom_eng', 'dom_hum', 'dom_cs']:
    print('########## PENDING ' + dom + ' ##########')
    rows = con.execute("""SELECT id, zh, type, born, one_liner FROM nodes
      WHERE domain=? AND id IN (SELECT node_id FROM evidence WHERE grade='C') ORDER BY zh""", (dom,)).fetchall()
    print('count:', len(rows))
    for r in rows:
        print(r['id'] + '|' + r['zh'] + '|' + r['type'] + '|' + str(r['born'] or '') + '|' + (r['one_liner'] or '')[:42])
    print('########## EXISTING ' + dom + ' ##########')
    rows = con.execute("""SELECT n.zh, n.type FROM nodes n WHERE n.domain=?
      AND n.id NOT IN (SELECT node_id FROM evidence WHERE grade='C') ORDER BY n.zh""", (dom,)).fetchall()
    print('count:', len(rows))
    for r in rows: print(r['zh'] + '|' + r['type'])
