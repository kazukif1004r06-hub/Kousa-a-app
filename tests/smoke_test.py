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
        check(pg.evaluate("() => document.querySelectorAll('.choice-exp-item').length") == 5, "解説が5肢分表示される")
        pg.click("#examToggleBtn"); pg.click("#examStartBtn")
        check(pg.is_visible(".exam-bar"), "模擬試験を開始できる")
        pg.evaluate("() => submitExam(false)")
        check(pg.is_visible(".exam-result"), "模擬試験を採点できる")
        pg.click("#examExitBtn")
        check(pg.is_visible(".disclaimer") and pg.is_visible(".app-footer"), "免責文が表示されている")
        check(not errs, "JavaScriptエラーなし " + "; ".join(errs[:3]))
        b.close()
finally:
    server.terminate()
sys.exit(1 if failures else 0)
