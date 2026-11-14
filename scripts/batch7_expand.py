# -*- coding: utf-8 -*-
"""batch7_expand.py — 边界扩展批次 (2026-11-14)
39 个新节点(7 跨域桥学科 + 32 前沿) → data/bulk/nodes.tsv
75 条生长边 → data/corpus/semantic.tsv
之后: python scripts/ingest.py && python scripts/semantic.py && python scripts/build_tree.py
"""
import sqlite3

NODES = [
    ("fld_compchem", "Field", "计算化学", "Computational chemistry", "dom_chem", "dom_chem", 1975, "", "用计算与模拟求解化学结构与反应的交叉学科", "", ""),
    ("fld_sysbio", "Field", "系统生物学", "Systems biology", "dom_bio", "dom_bio", 2000, "", "用系统与网络视角研究生物整体行为的交叉学科", "", ""),
    ("fld_qinfo", "Field", "量子信息科学", "Quantum information science", "dom_cs", "dom_cs", 1995, "", "以量子态编码与处理信息的物理学×计算机交叉学科", "", ""),
    ("fld_fineng", "Field", "金融工程", "Financial engineering", "dom_econ", "dom_econ", 1973, "", "用数学模型设计定价与对冲金融产品的交叉学科", "", ""),
    ("fld_neurecon", "Field", "神经经济学", "Neuroeconomics", "dom_soc", "dom_soc", 2000, "", "用神经科学手段研究经济决策的交叉学科", "", ""),
    ("fld_biomedeng", "Field", "生物医学工程", "Biomedical engineering", "dom_eng", "dom_eng", 1958, "", "工程原理应用于医疗设备与人体系统的交叉学科", "", ""),
    ("m_matinfo", "Method", "材料信息学", "Materials informatics", "dom_eng", "f_materials", 2011, "", "用数据科学加速材料发现(材料基因组计划)", "", ""),
    ("m_diffusion", "Method", "扩散模型", "Diffusion model", "dom_cs", "f_ai", 2015, "", "以逐步去噪生成内容的生成式模型族", "", ""),
    ("t_multimodal", "Technology", "多模态大模型", "Multimodal LLM", "dom_cs", "f_ai", 2021, "", "跨文本图像音视频统一理解与生成的大模型", "", ""),
    ("m_gnn", "Method", "图神经网络", "Graph neural network", "dom_cs", "f_ai", 2017, "", "在图结构上做表示学习的神经网络", "", ""),
    ("m_contrastive", "Method", "对比学习", "Contrastive learning", "dom_cs", "f_ai", 2020, "", "以正负样本对比习得通用表示的自监督方法", "", ""),
    ("t_qcomp", "Technology", "量子计算", "Quantum computing", "dom_cs", "f_arch", 1994, "", "以量子叠加与纠缠并行求解特定问题的计算范式", "", ""),
    ("fld_gw", "Field", "引力波天文学", "Gravitational-wave astronomy", "dom_physics", "dom_physics", 2015, "", "以引力波为信使观测致密天体的新窗口", "", ""),
    ("m_eht", "Method", "黑洞成像", "Black hole imaging", "dom_physics", "f_astro", 2019, "", "甚长基线干涉合成首张黑洞照片", "", ""),
    ("t_entdist", "Technology", "量子纠缠分发", "Quantum entanglement distribution", "dom_physics", "f_modern", 2016, "", "千公里级星地量子纠缠分发(墨子号)", "", ""),
    ("mat_qdot", "Material", "量子点", "Quantum dot", "dom_eng", "f_materials", 1993, "", "三维受限的半导体纳米晶, 尺寸决定发光颜色", "", ""),
    ("p_cosmoconst", "Problem", "宇宙学常数问题", "Cosmological constant problem", "dom_physics", "f_astro", 1998, "", "观测暗能量密度与真空理论值相差百个量级", "", ""),
    ("t_cart", "Technology", "CAR-T细胞疗法", "CAR-T cell therapy", "dom_med", "f_clinical", 2017, "", "基因改造 T 细胞识别并清除肿瘤的活细胞药物", "", ""),
    ("t_genetherapy", "Technology", "基因疗法", "Gene therapy", "dom_med", "f_clinical", 1990, "", "向患者细胞递送正常基因以治本", "", ""),
    ("m_precmed", "Method", "精准医学", "Precision medicine", "dom_med", "f_clinical", 2015, "", "按基因组与生活方式分层定制诊疗", "", ""),
    ("t_scseq", "Technology", "单细胞测序", "Single-cell sequencing", "dom_bio", "f_genetics", 2013, "", "逐细胞解析基因表达, 揭开细胞异质性", "", ""),
    ("t_spatt", "Technology", "空间转录组", "Spatial transcriptomics", "dom_bio", "f_molbio", 2016, "", "保留空间位置的基因表达图谱", "", ""),
    ("t_organchip", "Technology", "器官芯片", "Organ-on-a-chip", "dom_bio", "f_bioeng", 2010, "", "微流控芯片上培养器官样组织替代动物实验", "", ""),
    ("t_genedrive", "Technology", "基因驱动", "Gene drive", "dom_bio", "f_genetics", 2014, "", "强制遗传性状在种群中扩散的基因构造", "", ""),
    ("m_epimodel", "Method", "流行病建模", "Epidemic modeling", "dom_med", "f_epidemi", 2020, "", "SIR 等计算模型预测与评估疫情干预", "", ""),
    ("t_ssb", "Technology", "固态电池", "Solid-state battery", "dom_eng", "f_energy", 2016, "", "固态电解质替代液态电解液, 更高能量密度更安全", "", ""),
    ("t_perovskite", "Technology", "钙钛矿太阳能电池", "Perovskite solar cell", "dom_eng", "f_energy", 2012, "", "钙钛矿晶型吸光材料的新一代光伏", "", ""),
    ("t_greenh2", "Technology", "绿氢", "Green hydrogen", "dom_eng", "f_energy", 2020, "", "可再生能源电解水制氢的零碳路线", "", ""),
    ("ev_ignition", "Event", "核聚变点火", "Fusion ignition", "dom_eng", "f_nucleareng", 2022, "", "NIF 激光聚变首次实现能量净增益", "", ""),
    ("m_carbonprice", "Method", "碳定价", "Carbon pricing", "dom_earth", "f_climate", 2005, "", "碳税与碳市场为排放定价的政策工具", "", ""),
    ("c_sai", "Controversy", "平流层气溶胶注入", "Stratospheric aerosol injection", "dom_earth", "f_climate", 2010, "", "反射阳光降温地球的地球工程方案, 治理与风险争议大", "", ""),
    ("t_nano", "Technology", "纳米技术", "Nanotechnology", "dom_eng", "f_materials", 1981, "", "原子分子尺度上的操控与制造", "", ""),
    ("mat_mof", "Material", "金属有机框架", "Metal-organic framework", "dom_chem", "dom_chem", 1999, "", "金属节点+有机配体编织的多孔晶态材料", "", ""),
    ("m_selfasm", "Method", "自组装", "Self-assembly", "dom_chem", "dom_chem", 1990, "", "分子自发形成有序结构的过程, 自下而上制造的基础", "", ""),
    ("t_softbot", "Technology", "软机器人", "Soft robotics", "dom_eng", "f_mech", 2010, "", "柔性材料驱动的机器人, 适配人机共处", "", ""),
    ("t_drone", "Technology", "四旋翼无人机", "Quadcopter drone", "dom_eng", "f_aero", 2010, "", "四旋翼垂直起降的消费级飞行平台", "", ""),
    ("t_reusable", "Technology", "可重复使用火箭", "Reusable rocket", "dom_eng", "f_aero", 2015, "", "垂直回收复用火箭一级, 航天成本降一个量级", "", ""),
    ("fld_compling", "Field", "计算语言学", "Computational linguistics", "dom_hum", "dom_hum", 1957, "", "用计算方法研究语言的交叉学科", "", ""),
    ("m_evidpol", "Method", "循证政策", "Evidence-based policy", "dom_law", "f_admin", 2010, "", "以随机试验与数据评估公共政策", "", ""),
]

EDGES = [
    ("计算化学", "量子化学", "depends_on", 0.9), ("计算化学", "蒙特卡洛方法", "depends_on", 0.6),
    ("计算化学", "催化", "applied_in", 0.7), ("计算化学", "药物设计", "applied_in", 0.8),
    ("系统生物学", "基因组学", "depends_on", 0.85), ("系统生物学", "控制理论", "depends_on", 0.6),
    ("系统生物学", "生物技术", "applied_in", 0.6),
    ("量子信息科学", "量子纠缠", "depends_on", 0.9), ("量子信息科学", "信息论", "depends_on", 0.6),
    ("量子信息科学", "可计算性理论", "depends_on", 0.5),
    ("金融工程", "概率论", "depends_on", 0.8), ("金融工程", "随机过程", "depends_on", 0.8),
    ("金融工程", "金融", "applied_in", 0.8),
    ("神经经济学", "神经科学", "depends_on", 0.8), ("神经经济学", "博弈论", "depends_on", 0.7),
    ("神经经济学", "行为经济学", "depends_on", 0.7),
    ("生物医学工程", "控制理论", "depends_on", 0.6), ("生物医学工程", "X射线", "depends_on", 0.5),
    ("生物医学工程", "器官移植", "enables", 0.5), ("生物医学工程", "神经科学", "applied_in", 0.5),
    ("材料信息学", "数据科学", "depends_on", 0.8), ("材料信息学", "材料科学", "depends_on", 0.7),
    ("材料信息学", "催化", "applied_in", 0.5),
    ("扩散模型", "深度学习", "depends_on", 0.9), ("扩散模型", "概率论", "depends_on", 0.6),
    ("扩散模型", "多模态大模型", "enables", 0.6),
    ("多模态大模型", "大语言模型", "depends_on", 0.9), ("多模态大模型", "Transformer架构", "depends_on", 0.8),
    ("图神经网络", "深度学习", "depends_on", 0.8), ("图神经网络", "图论", "depends_on", 0.85),
    ("对比学习", "深度学习", "depends_on", 0.8), ("对比学习", "多模态大模型", "enables", 0.6),
    ("量子计算", "量子纠缠", "depends_on", 0.85), ("量子计算", "量子力学", "depends_on", 0.8),
    ("量子计算", "半导体", "depends_on", 0.5),
    ("引力波天文学", "广义相对论", "depends_on", 0.9), ("引力波天文学", "激光器", "depends_on", 0.7),
    ("引力波天文学", "数据科学", "depends_on", 0.5),
    ("黑洞成像", "广义相对论", "depends_on", 0.7), ("黑洞成像", "数据科学", "depends_on", 0.6),
    ("量子纠缠分发", "量子纠缠", "depends_on", 0.95), ("量子纠缠分发", "激光器", "depends_on", 0.7),
    ("量子点", "半导体", "depends_on", 0.85), ("量子点", "纳米技术", "depends_on", 0.7),
    ("量子点", "太阳能电池", "applied_in", 0.5),
    ("宇宙学常数问题", "广义相对论", "depends_on", 0.8), ("宇宙学常数问题", "量子力学", "depends_on", 0.7),
    ("CAR-T细胞疗法", "单克隆抗体", "depends_on", 0.8), ("CAR-T细胞疗法", "基因", "depends_on", 0.6),
    ("基因疗法", "基因", "depends_on", 0.8), ("基因疗法", "重组DNA技术", "depends_on", 0.8),
    ("精准医学", "基因组学", "depends_on", 0.85), ("精准医学", "DNA测序", "depends_on", 0.8),
    ("精准医学", "药物设计", "applied_in", 0.6),
    ("单细胞测序", "DNA测序", "depends_on", 0.9), ("单细胞测序", "基因组学", "depends_on", 0.7),
    ("空间转录组", "单细胞测序", "depends_on", 0.85),
    ("器官芯片", "生物技术", "depends_on", 0.5), ("器官芯片", "材料科学", "depends_on", 0.5),
    ("基因驱动", "CRISPR-Cas9基因编辑", "depends_on", 0.9), ("基因驱动", "基因", "depends_on", 0.6),
    ("基因驱动", "生态学", "applied_in", 0.6),
    ("流行病建模", "统计学", "depends_on", 0.7), ("流行病建模", "流行病学与公卫", "depends_on", 0.7),
    ("流行病建模", "大数据", "depends_on", 0.5),
    ("固态电池", "锂离子电池", "depends_on", 0.9), ("固态电池", "材料科学", "depends_on", 0.7),
    ("钙钛矿太阳能电池", "太阳能电池", "depends_on", 0.9), ("钙钛矿太阳能电池", "材料科学", "depends_on", 0.7),
    ("绿氢", "催化", "depends_on", 0.8), ("绿氢", "电解", "depends_on", 0.8),
    ("核聚变点火", "激光器", "depends_on", 0.9), ("核聚变点火", "材料科学", "depends_on", 0.5),
    ("碳定价", "气候变化", "depends_on", 0.7), ("碳定价", "经济学", "depends_on", 0.7),
    ("碳定价", "碳捕集与封存", "applied_in", 0.5),
    ("平流层气溶胶注入", "气候变化", "depends_on", 0.7), ("平流层气溶胶注入", "数值天气预报", "depends_on", 0.6),
    ("纳米技术", "半导体", "depends_on", 0.6), ("纳米技术", "量子力学", "depends_on", 0.5),
    ("纳米技术", "量子点", "enables", 0.8),
    ("金属有机框架", "有机化学", "depends_on", 0.8), ("金属有机框架", "晶体学", "depends_on", 0.7),
    ("金属有机框架", "催化", "applied_in", 0.6), ("金属有机框架", "碳捕集与封存", "applied_in", 0.7),
    ("自组装", "有机化学", "depends_on", 0.6), ("自组装", "纳米技术", "applied_in", 0.6),
    ("软机器人", "控制理论", "depends_on", 0.7), ("软机器人", "材料科学", "depends_on", 0.7),
    ("四旋翼无人机", "控制理论", "depends_on", 0.85), ("四旋翼无人机", "GPS与卫星导航", "depends_on", 0.7),
    ("四旋翼无人机", "锂离子电池", "depends_on", 0.7),
    ("可重复使用火箭", "现代火箭", "depends_on", 0.9), ("可重复使用火箭", "控制理论", "depends_on", 0.7),
    ("可重复使用火箭", "材料科学", "depends_on", 0.6),
    ("计算语言学", "语言学", "depends_on", 0.7), ("计算语言学", "机器学习", "depends_on", 0.7),
    ("计算语言学", "大语言模型", "enables", 0.6),
    ("循证政策", "循证医学", "depends_on", 0.7), ("循证政策", "气候变化", "applied_in", 0.4),
]

def main():
    with open("data/bulk/nodes.tsv", "a", encoding="utf-8") as f:
        for r in NODES:
            f.write("\t".join(str(x) for x in r) + "\n")
    with open("data/corpus/semantic.tsv", "a", encoding="utf-8") as f:
        f.write("# --- batch7 边界扩展 2026-11-14 ---\n")
        for a, b, t, w in EDGES:
            f.write(f"{a}\t{b}\t{t}\t{w}\n")
    print(f"appended {len(NODES)} nodes, {len(EDGES)} edges")
    # 预校验: 边端点可解析(含 batch7 新节点) 且不只有 cn_ 命中
    con = sqlite3.connect("atlas.db")
    cur = con.cursor()
    new_zh = {n[2] for n in NODES}
    bad = []
    zs = set()
    for a, b, t, w in EDGES:
        zs.add(a); zs.add(b)
    for z in sorted(zs - new_zh):   # 既有节点必须在库中
        r = cur.execute("SELECT id FROM nodes WHERE zh=?", (z,)).fetchall()
        if not r: bad.append((z, "MISSING"))
        elif all(x[0].startswith("cn_") for x in r): bad.append((z, "ONLY-CN"))
    print("端点问题:", bad if bad else "无 — 全部命中核心层")

if __name__ == "__main__":
    main()
