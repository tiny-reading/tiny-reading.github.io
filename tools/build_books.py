"""Turns the library artifact into one SQL file with the shelf data and each book's content.

usage: build_books.py LIBRARY.html IMG_DIR OUT.sql VERSION
The output holds the paid books. This repository is public, so never commit it.
"""
import base64, gzip, re, sys
from pathlib import Path

FREE = {"seed", "rain", "moon"}  # one sample per level

src, imgs, out, version = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4]
html = src.read_text(encoding="utf8")

def inline(s):
    return re.sub(r'src="img/([\w.]+)"', lambda m: 'src="data:image/jpeg;base64,%s"' %
                  base64.b64encode((imgs / m[1]).read_bytes()).decode(), s)

def own_ids(s, prefix):  # covers and pages share SVG ids in the original
    s = re.sub(r'\bid="([^"]+)"', rf'id="{prefix}\1"', s)
    s = re.sub(r'url\(#([^)]+)\)', rf'url(#{prefix}\1)', s)
    return re.sub(r'(xlink:href|href)="#([^"]+)"', rf'\1="#{prefix}\2"', s)

def q(s):
    return "'" + s.replace("'", "''") + "'"

books = {m[1]: m[2] for m in re.finditer(r'<main class="book view" id="book-[^"]+" data-id="([^"]+)" hidden>(.*?)</main>', html, re.S)}
rows = []
for level, body in re.findall(r'<section class="row" data-level="(\d)">(.*?)</section>', html, re.S):
    cards = re.findall(r'<a class="card" href="#[^"]+" style="--bg:([^"]+)" data-id="([^"]+)">.*?(<div class="cover.*?</div>)<h2>(.*?)</h2><p>.*?</p></a>', body, re.S)
    for pos, (bg, bid, cover, title) in enumerate(cards):
        content = books.pop(bid)
        pages = content.count('<section class="page')
        cover = inline(own_ids(cover, "cv-"))
        gz = base64.b64encode(gzip.compress(inline(content).encode(), 9, mtime=0)).decode()
        rows.append((bid, title.replace("\u200f", ""), pages, int(level), pos, bg, cover, gz))
if books:
    sys.exit("books without a shelf card: %s" % list(books))

with out.open("w", encoding="utf8") as f:
    f.write("begin;\n")
    for bid, title, pages, level, pos, bg, cover, gz in rows:
        f.write(f"""insert into private.books (id, title, pages, level, position, bg, cover, is_free)
values ({q(bid)}, {q(title)}, {pages}, {level}, {pos}, {q(bg)}, {q(cover)}, {str(bid in FREE).lower()})
on conflict (id) do update set title=excluded.title, pages=excluded.pages, level=excluded.level,
  position=excluded.position, bg=excluded.bg, cover=excluded.cover, is_free=excluded.is_free;
insert into private.book_content (book_id, html_gz, version) values ({q(bid)}, {q(gz)}, {q(version)})
on conflict (book_id) do update set html_gz=excluded.html_gz, version=excluded.version, updated_at=now();
""")
    f.write("commit;\n")
print(len(rows), "books,", out.stat().st_size, "bytes")
