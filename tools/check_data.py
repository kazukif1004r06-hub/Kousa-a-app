#!/usr/bin/env python3
"""問題データの整合性チェック。変更後に `python3 tools/check_data.py` で実行する。"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data", "questions")
CATEGORIES = {"総則・手続・監督", "一般構造", "構造計算・構造方法", "防火・避難・設備", "集団規定", "消防・関係法令"}
CONF = {"高", "中", "低"}

def load(path):
    t = open(path, encoding="utf-8").read()
    body = t[t.index("window.QUESTION_BANK.push(") + len("window.QUESTION_BANK.push("): t.rindex(");")]
    return json.loads("[" + body.strip().rstrip(",") + "]")

errors, warnings, total = [], [], 0
ids = set()
index_html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
app_js = open(os.path.join(ROOT, "js", "app.js"), encoding="utf-8").read()

for fn in sorted(os.listdir(DATA)):
    if not fn.endswith(".js"):
        continue
    code = fn[:-3]
    if f'data/questions/{fn}' not in index_html:
        errors.append(f"{fn}: index.html で読み込まれていません")
    if f'"{code}"' not in app_js:
        errors.append(f"{fn}: js/app.js の YEAR_ORDER に {code} がありません")
    try:
        qs = load(os.path.join(DATA, fn))
    except Exception as e:
        errors.append(f"{fn}: JSONとして読めません: {e}")
        continue
    if len(qs) != 17:
        warnings.append(f"{fn}: 問題数が {len(qs)} 問です（考査Aは通常17問）")
    for q in qs:
        total += 1
        qid = q.get("id", "?")
        p = lambda m: errors.append(f"{qid}: {m}")
        if qid in ids: p("id が重複しています")
        ids.add(qid)
        if q.get("year") != code: p(f"year が {code} ではありません")
        if qid != f"{code}-{q.get('num', 0):02d}": p("id と year/num が一致しません")
        if q.get("category") not in CATEGORIES: p(f"category が不正: {q.get('category')}")
        if len(q.get("choices", [])) != 5: p("choices が5つではありません")
        exps = q.get("explanations", [])
        if len(exps) != 5: p("explanations が5つではありません")
        ans = q.get("answer")
        al = ans if isinstance(ans, list) else [ans]
        if not al or any(a not in (1, 2, 3, 4, 5) for a in al): p(f"answer が不正: {ans}")
        if q.get("official") and q.get("claude"): p("official と claude が両方付いています")
        if not q.get("official"):
            if not q.get("claude"): p("公式正答でないのに claude: true がありません")
            if q.get("confidence") not in CONF: p("confidence（高/中/低）がありません")
            if not q.get("claudeNote"): p("claudeNote がありません")
        if len(exps) == 5:
            marked = [i + 1 for i, x in enumerate(exps) if "正答肢" in x or x.startswith("【正答")]
            if sorted(marked) != sorted(al):
                p(f"解説の正答肢の印 {marked} と answer {al} が一致しません")
        if "details" in q:
            ds = q["details"]
            if not isinstance(ds, list) or len(ds) != 5 or not all(isinstance(x, str) and x.strip() for x in ds):
                p("details は空でない文字列5つにしてください")
            else:
                for i, x in enumerate(ds):
                    if not x.startswith("■"): p(f"details[{i}] は「■ 見出し：」で始めてください")
                    if "【" in x[:3]: p(f"details[{i}] に判定（【正しい】など）を書かないでください（判定は explanations に書く）")
        if "point" in q and not (isinstance(q["point"], str) and q["point"].strip()):
            p("point が空です")
        if q.get("image") and not os.path.exists(os.path.join(ROOT, "images", f"{qid}.png")):
            p("images/ に画像がありません")

print(f"問題数: {total}")
print(f"詳しい解説あり: {sum(1 for fn in sorted(os.listdir(DATA)) if fn.endswith('.js') for q in load(os.path.join(DATA, fn)) if q.get('details'))}問")
for w in warnings: print("注意:", w)
for e in errors: print("エラー:", e)
if errors:
    sys.exit(1)
print("OK: 問題は見つかりませんでした")
