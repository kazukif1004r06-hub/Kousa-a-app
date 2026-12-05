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
        check(pg.evaluate("() => { const i = document.querySelector('.q-image img'); return !!i && i.naturalWidth > 0; }"), "最初の問題の画像が表示される")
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
