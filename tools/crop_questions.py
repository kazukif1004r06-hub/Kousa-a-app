#!/usr/bin/env python3
"""
考査AのPDFから、問題ごとの画像（images/{CODE}-{NN}.png）と自動抽出テキストを作る。

使い方:
  pip install pypdfium2 pillow
  python3 tools/crop_questions.py 試験問題.pdf R8
  → images/R8-01.png 〜 R8-17.png と tools/out/R8_text.json を出力

注意:
- 文字の位置・描画とも pypdfium2 を使う（poppler の pdftoppm はフォント未埋め込みのPDFで数値が欠けることがある）。
- 画像ベース（スキャン）のPDFは文字位置が取れないため、このスクリプトでは切り出せない。
- 出力後は画像を目で確認すること（表・図の欠け、余白、黒帯）。
"""
import json, os, re, sys
import pypdfium2 as pdfium
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DPI = 150
MARKER = re.compile(r'【\s*(?:N\s*[oO0]\s*[.．]?|№)\s*(\d+)')

def find_markers(doc):
    pages, markers = [], []
    for pi in range(len(doc)):
        pg = doc[pi]; W, H = pg.get_size(); tp = pg.get_textpage()
        n = tp.count_chars(); txt = tp.get_text_range(0, n) if n else ""
        boxes = []
        for ci in range(n):
            ch = txt[ci] if ci < len(txt) else ""
            if not ch.strip():
                continue
            l, b, r, t = tp.get_charbox(ci)
            if r - l > 0:
                boxes.append((H - t, H - b))
        body = [y for y in boxes if y[0] <= H * 0.9]
        foot = [y for y in boxes if y[0] > H * 0.9]
        top = min([y[0] for y in body], default=50) - 4
        bot = (min(y[0] for y in foot) - 4) if foot else H * 0.93
        pages.append((W, H, top, bot, txt))
        for m in MARKER.finditer(txt):
            l, b, r, t = tp.get_charbox(m.start())
            if l < 160:
                markers.append((pi, H - t, int(m.group(1))))
    seen, uniq = set(), []
    for m in sorted(markers):
        if m[2] not in seen:
            seen.add(m[2]); uniq.append(m)
    return pages, uniq

def strip_black_band(c):
    """ページ下部の黒い帯（8px以上連続して6割以上が濃い行）を除く。"""
    px = c.load(); w, h = c.size; xs = range(0, w, 4); run = 0
    for y in range(h):
        dark = sum(1 for x in xs if px[x, y] < 80) / len(xs)
        run = run + 1 if dark > 0.6 else 0
        if run >= 8:
            return c.crop((0, 0, w, max(1, y - run - 1)))
    return c

def tight(c):
    """わずかな線（トンボ等）を無視して余白を詰める。"""
    w, h = c.size; px = c.load()
    rows = [y for y in range(h) if sum(1 for x in range(0, w, 2) if px[x, y] < 128) >= 4]
    cols = [x for x in range(w) if sum(1 for y in range(0, h, 2) if px[x, y] < 128) >= 4]
    if not rows or not cols:
        return None
    return c.crop((max(0, cols[0] - 6), max(0, rows[0] - 4), min(w, cols[-1] + 8), min(h, rows[-1] + 6)))

def main(pdf_path, code):
    doc = pdfium.PdfDocument(pdf_path)
    pages, markers = find_markers(doc)
    nums = [m[2] for m in markers]
    print("見つかった問題番号:", nums)
    out_img = os.path.join(ROOT, "images"); os.makedirs(out_img, exist_ok=True)
    renders = {}
    def img(pi):
        if pi not in renders:
            renders[pi] = doc[pi].render(scale=DPI / 72, grayscale=True).to_pil().convert("L")
        return renders[pi]
    texts = {}
    for i, (pi, y, n) in enumerate(markers):
        qi, qy = (markers[i + 1][0], markers[i + 1][1]) if i + 1 < len(markers) else (len(pages) - 1, None)
        parts = []
        for p in range(pi, qi + 1):
            W, H, top, bot, _ = pages[p]
            a = y - 6 if p == pi else top
            b = (qy - 6) if (p == qi and qy is not None) else bot
            if b - a <= 12:
                continue
            im = img(p); k = im.size[1] / H
            c = strip_black_band(im.crop((int(30 * k), int(a * k), int((W - 30) * k), int(b * k))))
            c = tight(c)
            if c is not None:
                parts.append(c)
        width = max(p.size[0] for p in parts); height = sum(p.size[1] for p in parts) + 8 * (len(parts) - 1)
        canvas = Image.new("L", (width, height), 255); yy = 0
        for p in parts:
            canvas.paste(p, (0, yy)); yy += p.size[1] + 8
        canvas.quantize(colors=4).save(os.path.join(out_img, f"{code}-{n:02d}.png"), optimize=True)
    # 自動抽出テキスト（下書き。分数・ただし書き・肢の区切りが崩れるので、原本画像と照合して直してから登録する）
    full = "\n".join(p[4] for p in pages)
    chunks = MARKER.split(full)
    for j in range(1, len(chunks), 2):
        n = int(chunks[j]); body = re.sub(r"\s+", "", chunks[j + 1]).lstrip("】")
        parts = re.split(r"(?<![0-9])([1-5])[.．]", body)
        stem = parts[0]; choices = [""] * 5
        for k in range(1, len(parts) - 1, 2):
            idx = int(parts[k]) - 1
            if 0 <= idx < 5 and not choices[idx]:
                choices[idx] = parts[k + 1]
        texts.setdefault(n, {"question": stem, "choices": choices})
    os.makedirs(os.path.join(ROOT, "tools", "out"), exist_ok=True)
    out = os.path.join(ROOT, "tools", "out", f"{code}_text.json")
    json.dump(texts, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"画像 {len(markers)} 枚を images/ に、テキストを {out} に出力しました")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__); sys.exit(1)
    main(sys.argv[1], sys.argv[2])
