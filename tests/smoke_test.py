#!/usr/bin/env python3
"""
ブラウザでの動作確認（スマホ幅）。
  pip install playwright && python3 -m playwright install chromium
  python3 tests/smoke_test.py
"""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8765
server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT)], cwd=ROOT,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
failures = []
def check(cond, msg):
    print(("OK   " if cond else "NG   ") + msg)
    if not cond: failures.append(msg)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844}); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(f"http://localhost:{PORT}/index.html"); pg.wait_for_timeout(800)
        n = pg.evaluate("() => QUESTIONS.length")
        check(n >= 204, f"問題数 {n}")
        check(pg.evaluate("() => QUESTIONS.filter(q => q.image).every(q => q.id)"), "画像付き問題にidがある")
        check(pg.evaluate("() => QUESTIONS.every(q => q.choices.length === 5 && q.choices.every(c => c.trim()))"), "全問題の選択肢が文字で入っている")
        check(pg.evaluate("() => document.querySelectorAll('#choicesContainer .choice-btn .choice-text').length") == 5, "選択肢が文字のボタンで表示される")
        pg.click(".orig-image summary"); pg.wait_for_timeout(500)
        check(pg.evaluate("() => { const i = document.querySelector('.orig-image .q-image img'); return !!i && i.naturalWidth > 0; }"), "原本の問題画像を開ける")
        pg.evaluate("() => { state.currentId = 'R5-13'; renderAll(); }"); pg.wait_for_timeout(800)
        check(pg.evaluate("() => { const i = document.querySelector('.q-image img'); return !!i && i.naturalWidth > 0 && !document.querySelector('.orig-image'); }"), "図のある問題は原本画像を最初から表示する")
        pg.evaluate("() => { state.currentId = 'R4-13'; renderAll(); }")
        check(pg.evaluate("() => document.querySelectorAll('.q-table tbody tr').length") == 7, "表のある問題は表を表示する")
        check(pg.evaluate("() => document.documentElement.scrollWidth <= 390"), "390px幅で横にはみ出さない")
        pg.evaluate("() => { state.currentId = 'R7-01'; renderAll(); }")
        pg.click("#choicesContainer .choice-btn[data-choice='5']")
        check(pg.is_visible(".result-banner"), "解答すると結果が表示される")
        pg.wait_for_timeout(700)
        check(pg.evaluate("() => { const r = document.getElementById('resultHead').getBoundingClientRect(); return r.top >= 0 && r.top < 200; }"), "解答後に結果の位置まで自動スクロールする")
        check(pg.is_visible("#copyPromptTopBtn") and "AIに聴く" in pg.inner_text("#copyPromptTopBtn"), "「AIに聴く」ボタンがある")
        pg.click("#copyPromptTopBtn"); pg.wait_for_timeout(200)
        items = pg.evaluate("() => [...document.querySelectorAll('#askMenu .ask-item')].map(b => b.dataset.ai)")
        check(items == ["gemini", "claude", "copy"], f"AIに聴くメニューにGemini・Claude・コピーがある {items}")
        purposes = pg.evaluate("() => [...document.querySelectorAll('#askMenu .ask-purpose')].map(b => b.dataset.purpose)")
        check(purposes == ["detail", "similar"], f"「検証＋詳細説明」「検証＋類題」の2つを選べる（一覧表はなし） {purposes}")
        labels = pg.evaluate("() => [...document.querySelectorAll('#askMenu .ask-purpose, #askMenu .ask-label, #askMenu .ask-item')].map(b => b.textContent).join(' ')")
        check("詳細説明" in labels and "一覧表" not in labels and "聞" not in labels and "何を聴く" in labels, "メニューの表記が「聴く」「詳細説明」になっている")
        prompts = pg.evaluate("""() => { const q = QUESTIONS.find(x => x.id === 'R7-01');
            const si = buildAskPrompt(q, null, 'similar'), ok = buildAskPrompt(q, null, 'detail');
            state.answers['R7-01'] = 1; const ng = buildAskPrompt(q, null, 'detail'), ps = askPurposes(q).map(x => x[0]);
            delete state.answers['R7-01']; renderAll(); const hint = !document.getElementById('copyPromptTopBtn'), ps0 = askPurposes(q).map(x => x[0]);
            state.answers['R7-01'] = 5; renderAll(); return {si, ng, ps, hint, ps0, ok}; }""")
        check("検証してください" in prompts["ok"] and "説明しきれない点" in prompts["ok"] and "【アプリの正答】肢5" in prompts["ok"] and "条文のポイント" in prompts["ok"] and "間違えた" not in prompts["ok"], "検証＋詳細説明の質問文にアプリの正答と詳しい解説が入る")
        check("説明しきれない点" in prompts["ng"] and "肢1を選んで間違えた" in prompts["ng"] and prompts["ps"] == ["detail", "similar"], "不正解のときの詳細説明は選んだ肢の誤りにも触れる")
        check("検証してください" in prompts["si"] and "○×問題を5問" in prompts["si"], "検証＋類題の質問文を作れる")
        check(prompts["hint"] and "hint" not in prompts["ps0"], "解答前は「AIに聴く」を出さない（ヒントはなし）")
        check("PDFファイル" not in prompts["ok"] + prompts["si"] and "一覧表" not in prompts["ok"] + prompts["si"] and "【聴きたいこと】" in prompts["ok"], "一覧表（PDF）の依頼はなく、自由記入欄は「聴きたいこと」")
        pg.click("#copyPromptTopBtn"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => { const r = document.getElementById('askMenu').getBoundingClientRect(); return r.left >= 0 && r.right <= 390; }"), "AIに聴くメニューが画面からはみ出さない")
        pg.keyboard.press("Escape"); pg.click("#copyPromptExpBtn"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => { const r = document.getElementById('askMenu').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }"), "解答後のAIに聴くメニューが画面の上下からはみ出さない")
        pg.keyboard.press("Escape"); pg.click("#copyPromptTopBtn"); pg.wait_for_timeout(200)
        pg.click("#askMenu .ask-item[data-ai='copy']"); pg.wait_for_timeout(200)
        check(not pg.is_visible("#askMenu") and "コピー" in pg.inner_text("#toast"), "コピーを選ぶとメニューが閉じてコピーされる")
        with pg.context.expect_page() as popup:
            pg.click("#copyPromptTopBtn"); pg.click("#askMenu .ask-item[data-ai='claude']")
        url = popup.value.url
        popup.value.close()
        check(url.startswith("https://claude.ai/new?q=") and "%E8%80%83%E6%9F%BBA" in url, "Claudeで聴くと質問文入りで開く")
        check(pg.evaluate("() => document.querySelectorAll('#choicesContainer .choice-block .choice-exp-item').length") == 5, "解説が各選択肢の下に5肢分表示される")
        check(pg.evaluate("() => document.querySelectorAll('#choicesContainer details.exp-more').length") == 5, "詳しい解説（▶ 詳しく）が各肢に表示される")
        check(not pg.is_visible("#choicesContainer .exp-more-body"), "詳しい解説は最初は閉じている")
        pg.click("#choicesContainer details.exp-more summary"); pg.wait_for_timeout(200)
        check(pg.is_visible("#choicesContainer .exp-more-body .dl-h"), "▶ 詳しくを押すと見出し付きの解説が開く")
        check(pg.evaluate("() => getComputedStyle(document.querySelector('.nav-footer')).position") == "fixed", "前へ・次へが画面下に固定される")
        # 最初の画面で問題が見える
        pg.evaluate("() => { delete state.answers['R7-01']; renderAll(); window.scrollTo(0, 0); }"); pg.wait_for_timeout(300)
        check(pg.evaluate("() => document.querySelector('#questionCard .q-text').getBoundingClientRect().top < 844 * 0.6"), "最初の画面で問題文が見える")
        check(not pg.is_visible("#examToggleBtn"), "演習ツールはメニューに収納されている")
        # 肢別○×モード
        pg.click("#modeSwitch .mode-btn[data-mode='ox']"); pg.wait_for_timeout(300)
        n_ox = pg.evaluate("() => oxItemsAll().length")
        check(n_ox >= 900, f"肢別○×の肢数 {n_ox}")
        bad_ox = pg.evaluate("""() => { const by = {}; oxItemsAll().forEach(it => (by[it.q.id] = by[it.q.id] || []).push(it));
            return Object.values(by).filter(its => { const q = its[0].q, ans = [].concat(q.answer);
              const a = new Set(its.filter(i => ans.includes(i.n)).map(i => i.o)), o = new Set(its.filter(i => !ans.includes(i.n)).map(i => i.o));
              const ok = a.size === 1 && o.size === 1 && [...a][0] !== [...o][0];
              return !ok && !q.explanations.some(e => e.includes('疑義')); }).map(its => its[0].q.id); }""")
        check(not bad_ox, "○×の判定が正答肢と食い違わない " + ",".join(bad_ox))
        check(pg.is_visible(".ox-statement") and pg.evaluate("() => document.querySelectorAll('#oxButtons .ox-btn').length") == 2, "○×の問題と2つのボタンが表示される")
        pg.click("#oxButtons .ox-btn[data-ox='o']"); pg.wait_for_timeout(300)
        check(pg.is_visible("#oxResult .result-banner") and pg.is_visible("#oxResult .choice-exp-item"), "○×に答えると判定と解説が表示される")
        check(pg.evaluate("() => Object.keys(state.oxAnswers).length") == 1, "○×の結果が保存される")
        pg.evaluate("() => document.querySelector('#statusFilterGroup .chip[data-status=\"UNANSWERED\"]').click()"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => getOxItems().every(it => state.oxAnswers[it.id] === undefined)"), "○×でも絞り込みの「未解答のみ」が使える")
        pg.evaluate("() => document.querySelector('#statusFilterGroup .chip[data-status=\"WRONG\"]').click()"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => getOxItems().every(it => state.oxAnswers[it.id] === 0)"), "○×でも絞り込みの「不正解のみ」が使える")
        pg.evaluate("() => document.querySelector('#statusFilterGroup .chip[data-status=\"ALL\"]').click()"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => getComputedStyle(document.querySelector('#statusFilterGroup .chip[data-status=\"WRONG\"]')).display") != "none", "○×モードでも「不正解のみ」のボタンが表示される")
        check(pg.is_visible("#copyPromptTopBtn") and pg.is_visible("#copyPromptExpBtn"), "○×モードにAIに聴くボタンがある")
        ox_prompt = pg.evaluate("() => { const it = oxItemsAll().find(i => i.id === state.oxCurrent); return buildAskPrompt(it.q, it); }")
        check("この肢（肢" in ox_prompt and "自分の解答" in ox_prompt and "アプリの判定" in ox_prompt, "○×用の質問プロンプトを作れる")
        pg.click("#nextBtn"); pg.wait_for_timeout(200)
        check(pg.evaluate("() => state.oxCurrent") != pg.evaluate("() => Object.keys(state.oxAnswers)[0]"), "○×で次の肢へ進める")
        check(pg.evaluate("() => document.documentElement.scrollWidth <= 390"), "○×モードも390px幅で横にはみ出さない")
        pg.click("#modeSwitch .mode-btn[data-mode='q']"); pg.wait_for_timeout(200)
        pg.click("#menuBtn"); pg.click("#examToggleBtn"); pg.click("#examStartBtn")
        check(pg.is_visible(".exam-bar"), "模擬試験を開始できる")
        pg.evaluate("() => submitExam(false)")
        check(pg.is_visible(".exam-result"), "模擬試験を採点できる")
        pg.click("#examExitBtn")
        check(pg.is_visible(".disclaimer") and pg.is_visible(".app-footer"), "免責文が表示されている")
        home = pg.evaluate("""async () => { const l = document.querySelector('link[rel=manifest]'); const m = await (await fetch(l.href)).json();
            const icons = await Promise.all(m.icons.concat([{src: document.querySelector('link[rel=apple-touch-icon]').getAttribute('href')}]).map(i => fetch(i.src).then(r => r.ok)));
            return {display: m.display, icons: icons.every(Boolean), mode: document.getElementById('storageMode').textContent, persist: typeof requestPersistentStorage}; }""")
        check(home["display"] == "standalone" and home["icons"] and "ブラウザで開いています" in home["mode"] and home["persist"] == "function", f"ホーム画面に追加するとアプリとして開ける設定がある {home}")
        cnt = pg.evaluate("""() => { const r = {}; const m = state.mode; state.mode = 'q';
          for (const k of ['REVISED','HIGHCONF','MIDLOWCONF']) { state.filterStatus = k; r[k] = getFilteredQuestions().length; }
          state.filterStatus = 'ALL'; state.mode = m; return r; }""")
        chips = pg.eval_on_selector_all("#statusFilterGroup .chip", "els => els.map(e => e.dataset.status)")
        check(chips == ["ALL", "UNANSWERED", "WRONG", "FLAGGED", "REVISED", "HIGHCONF", "MIDLOWCONF"], "状態の絞り込みが整理されている " + str(chips))
        check(cnt["HIGHCONF"] + cnt["MIDLOWCONF"] == 204 and cnt["REVISED"] >= 10, "確度：高／中・低と法改正ありで絞り込める " + str(cnt))
        check(not errs, "JavaScriptエラーなし " + "; ".join(errs[:3]))
        b.close()
finally:
    server.terminate()
sys.exit(1 if failures else 0)
