"""Reads data out of HTML with Python alone.

This is a second, independent way to read a page, used when the main reader in the browser finds nothing.
"""
import re
from html.parser import HTMLParser
from urllib.parse import urljoin

VOID = set("area base br col embed hr img input link meta source track wbr".split())
SKIP = {"script", "style", "noscript", "head", "svg", "select", "textarea", "iframe"}
SITE_AREAS = {"nav", "footer", "aside"}
BLOCK = set("address article aside blockquote body dd details div dl dt fieldset figure footer form h1 h2 h3 h4 h5 h6 "
            "header hr li main nav ol p pre section table tbody td th thead tr ul".split())
# Tags that end an earlier one when the page leaves out the closing tag.
ENDS = {"li": {"li"}, "p": {"p"}, "td": {"td", "th"}, "th": {"td", "th"}, "tr": {"tr", "td", "th"},
        "dt": {"dt", "dd"}, "dd": {"dt", "dd"}, "option": {"option"}}
PRICE = re.compile(r"(from |only )?([$€£₹¥₩]|rs\.?|inr|usd|eur|gbp)\s?\d[\d.,]*|\d[\d.,\s]*([$€£₹¥₩]|usd|eur|gbp|inr|rs)$", re.I)
KINDS = {**{f"h{n}": f"Heading {n}" for n in range(1, 7)}, "p": "Paragraph", "li": "List item", "blockquote": "Quote", "pre": "Code"}


def clean(text):
    return re.sub(r"[\s\u200b\u200e\u200f\ufeff]+", " ", text or "").strip()


class Node:
    __slots__ = ("tag", "attrs", "parent", "children")

    def __init__(self, tag, attrs=(), parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []

    def elements(self):
        return [c for c in self.children if isinstance(c, Node)]

    def walk(self):
        stack = [self]
        while stack:
            node = stack.pop()
            yield node
            stack.extend(reversed(node.elements()))

    def find(self, *tags):
        return [n for n in self.walk() if n.tag in tags]

    def skipped(self):
        style = (self.attrs.get("style") or "").replace(" ", "")
        return (self.tag in SKIP or "hidden" in self.attrs or "display:none" in style
                or (self.tag == "template" and "shadowrootmode" not in self.attrs))

    def text(self):
        parts, stack = [], [self]
        while stack:
            item = stack.pop()
            if isinstance(item, str):
                parts.append(item)
            elif not item.skipped():
                gap = [" "] if item.tag in BLOCK or item.tag == "br" else []
                stack.extend(gap + item.children[::-1] + gap)
        return clean("".join(parts))

    def full_text(self):
        """Text cut off with "..." or in the middle of a word often has the full version in its tooltip."""
        text = self.text()
        start = re.sub(r"\s*(\.{3}|…)$", "", text).lower()
        dots = start != text.lower()
        if len(start) > 2 if dots else 10 <= len(text) <= 300:
            for node in (self, self.parent, *(self.elements() if dots else ())):
                longer = clean(node.attrs.get("title") or node.attrs.get("aria-label")) if node else ""
                if len(longer) > len(start) and longer.lower().startswith(start) and (dots or longer[len(text) - 1:len(text) + 1].isalnum()):
                    return longer
        return text

    def place(self):
        """Where this element is, roughly: its own first class and the tags around it."""
        names, node = [self.step()], self.parent
        while node and len(names) < 5:
            names.append(node.tag)
            node = node.parent
        return tuple(names)

    def step(self):
        names = [c for c in (self.attrs.get("class") or "").split() if not re.search(r"\d{3}", c)]
        return self.tag + (f".{names[0]}" if names else "")


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = self.here = Node("root")

    def handle_starttag(self, tag, attrs):
        node = self.here
        while tag in ENDS and node.parent and node.tag not in ("table", "ul", "ol", "dl", "div", "section", "article"):
            if node.tag in ENDS[tag]:
                self.here = node.parent
                if tag != "tr" or node.tag == "tr":
                    break
            node = node.parent
        node = Node(tag, attrs, self.here)
        self.here.children.append(node)
        if tag not in VOID:
            self.here = node

    def handle_startendtag(self, tag, attrs):
        self.here.children.append(Node(tag, attrs, self.here))

    def handle_endtag(self, tag):
        node = self.here
        while node.parent:
            if node.tag == tag:
                self.here = node.parent
                return
            node = node.parent

    def handle_data(self, data):
        self.here.children.append(data)


def read_text(root):
    rows, line = [], []

    def flush(kind):
        text = clean("".join(line))
        line.clear()
        if text:
            rows.append([kind, text])

    def visit(node, kind):
        for child in node.children:
            if isinstance(child, str):
                line.append(child)
            elif child.skipped() or child.tag in SITE_AREAS or child.tag == "button":
                continue
            elif child.tag in BLOCK:
                flush(kind)
                visit(child, KINDS.get(child.tag, kind))
                flush(KINDS.get(child.tag, kind))
            elif child.tag == "br":
                line.append(" ")
            else:
                visit(child, kind)

    visit(next(iter(root.find("body")), root), "Paragraph")
    flush("Paragraph")
    return rows


def read_tables(root):
    tables = []
    for table in root.find("table"):
        if any(t is not table for t in table.find("table")):
            continue
        rows, heads = [], []
        for tr in table.find("tr"):
            cells = [c for c in tr.elements() if c.tag in ("td", "th")]
            line = []
            for cell in cells:
                span = cell.attrs.get("colspan") or "1"
                line += [cell.text()] * (min(int(span), 50) if span.isdigit() else 1)
            if cells and all(c.tag == "th" for c in cells) and not rows:
                heads = line
            elif any(line):
                rows.append(line)
        width = max([len(heads), *map(len, rows)], default=0)
        if rows and width > 1:
            caption = next((c.text() for c in table.find("caption")), "")
            tables.append({
                "id": f"table-{len(tables) + 1}", "title": caption or f"Table {len(tables) + 1}",
                "columns": [heads[i] if i < len(heads) and heads[i] else f"Column {i + 1}" for i in range(width)],
                "rows": [r + [""] * (width - len(r)) for r in rows]})
    return tables


def read_items(root, base):
    """Finds the largest set of similar neighbours, such as products, and turns each into a row."""
    def record(item):
        found = {}

        def visit(node, path):
            if node.skipped() or node.tag == "button":
                return
            if node.tag == "img":
                source = node.attrs.get("data-src") or node.attrs.get("src")
                if source and not source.startswith("data:"):
                    found.setdefault(("image", path), []).append(urljoin(base, source))
            if node.tag == "a" and node.attrs.get("href"):
                found.setdefault(("link", path), []).append(urljoin(base, node.attrs["href"]))
            if any(isinstance(c, str) and c.strip() for c in node.children):
                found.setdefault(("text", path), []).append(node.full_text())
                return
            for child in node.elements():
                visit(child, f"{path}>{child.step()}")

        visit(item, "")
        return found

    sizes = {}  # how much text each element holds, children first
    for node in reversed(list(root.walk())):
        sizes[id(node)] = 0 if node.skipped() else sum(len(c.strip()) if isinstance(c, str) else sizes[id(c)] for c in node.children)
    # Items in the same place on the page belong together, also when they are spread over the rows of a grid.
    groups, stack = {}, [root]
    while stack:
        parent = stack.pop()
        if parent.tag in SITE_AREAS or parent.skipped():
            continue
        place = parent.place()
        for child in parent.elements():
            if child.tag not in ("p", "option", "br", "script", "link", "meta"):
                groups.setdefault((place, child.step()), []).append(child)
        stack.extend(reversed(parent.elements()))
    best, best_score = [], 0
    for items in groups.values():
        if len(items) < 3:
            continue
        # An irregular sample, so that a repeating pattern in the list can't give a false picture.
        sample = [set(record(items[int(i * 0.618034 % 1 * len(items))])) for i in range(min(12, len(items)))]
        common = {k for r in sample for k in r if sum(k in s for s in sample) >= len(sample) / 2}
        alike = sum(len(r & common) / (len(r | common) or 1) for r in sample) / len(sample)
        score = len(items) ** 0.5 * min(len(common), 8) * alike ** 2 * sum(sizes[id(i)] for i in items) ** 0.5
        if score > best_score:
            best, best_score = items, score
    best = [r for r in map(record, best) if r]
    if not best:
        return []
    keys = list(dict.fromkeys(k for r in best for k in r))
    keys = [k for k in keys if len(best) < 10 or sum(k in r for r in best) > 1]
    # The same link often sits on both the picture and the title, so keep only the first of equal columns.
    different = {}
    for key in keys:
        different.setdefault((key[0], tuple(tuple(r.get(key, ())) for r in best)), key)
    keys = list(different.values())
    columns, labels = [], []
    for kind, path in keys:
        values = [(r.get((kind, path)) or [""])[0] if kind != "text" else " | ".join(r.get((kind, path), [])) for r in best]
        filled = [v for v in values if v]
        if kind == "text" and len(filled) > 3 and len(set(filled)) == 1:
            if filled[0].endswith(":"):
                labels += [part.strip(" :") for part in filled[0].split(" | ")]  # "Capital:" names the value after it
                continue
            if any(k == "link" and path.startswith(p) for k, p in keys):
                continue  # "View details" says nothing
        near = path.split(">")[:-3:-1]  # the element itself and the one around it
        named = re.sub(r"[-_]+", " ", next((n.partition(".")[2] for n in near if "." in n), "")).capitalize()
        # "Author: Asha" in every item: the words before the colon name the column.
        start = re.match(r"([^\W\d][^:\d]{0,30}):\s", filled[0]) if kind == "text" and filled else None
        if start and len(filled) > 3 and all(v.startswith(start[1] + ":") for v in filled):
            named, values = start[1], [v[len(start[0]) - 1:].strip() for v in values]
        elif kind == "text" and labels and not any(re.match(r"h\d", n) for n in near):
            named = labels.pop(0)
        elif sum(bool(PRICE.match(v)) for v in filled) > len(filled) * 0.7:
            named = "Price"
        elif any(re.match(r"h\d", n) for n in near):
            named = "Title"
        columns.append(({"image": "Image", "link": "Link"}.get(kind) or named or "Text", values))
    columns.sort(key=lambda c: c[0] != "Title")
    names, used = [], {}
    for name, _ in columns:
        used[name] = used.get(name, 0) + 1
        names.append(name if used[name] == 1 else f"{name} {used[name]}")
    return [{"id": "items", "title": "Items", "columns": names, "rows": [list(r) for r in zip(*(v for _, v in columns))]}]


def unique(rows, column):
    return list({r[column]: r for r in reversed(rows)}.values())[::-1]


def read(html, url, types):
    """Returns { title, url, sections, missing } in the same shape as the main reader."""
    tree = Tree()
    tree.feed(html)
    root = tree.root
    base = next((urljoin(url, b.attrs["href"]) for b in root.find("base") if b.attrs.get("href")), url)
    title = next((clean("".join(c for c in t.children if isinstance(c, str))) for t in root.find("title")), "") or url
    sections, missing = [], []

    def add(kind, name, columns, rows):
        if rows:
            sections.append({"id": kind, "title": name, "columns": columns, "rows": rows})

    for kind in types:
        before = len(sections)
        if kind == "text":
            add(kind, "Page text", ["Type", "Text"], read_text(root))
        elif kind == "headings":
            heads = [[h.tag.upper(), h.text()] for h in root.find("h1", "h2", "h3", "h4", "h5", "h6")]
            add(kind, "Headings", ["Level", "Heading"], [h for h in heads if h[1]])
        elif kind == "links":
            links = [[a.text(), urljoin(base, a.attrs["href"])] for a in root.find("a") if a.attrs.get("href")]
            add(kind, "Links", ["Text", "URL"], unique([r for r in links if r[1].startswith("http")], 1))
        elif kind == "images":
            images = [[clean(i.attrs.get("alt")), urljoin(base, i.attrs.get("data-src") or i.attrs.get("src") or "")] for i in root.find("img")]
            add(kind, "Images", ["Description", "URL"], unique([r for r in images if r[1].startswith("http") and r[1] != base], 1))
        elif kind == "contacts":
            text = next(iter(root.find("body")), root).text()
            rows = [["Email", e.lower()] for e in re.findall(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-zA-Z]{2,}", text)]
            rows += [["Phone", p] for p in re.findall(r"\+\d[\d ().-]{8,17}\d", text)]
            add(kind, "Emails and phones", ["Type", "Value"], unique(rows, 1))
        elif kind == "details":
            rows = [["Title", title]] + [[m.attrs.get("name") or m.attrs.get("property"), clean(m.attrs.get("content"))] for m in root.find("meta")
                                         if (m.attrs.get("name") or m.attrs.get("property")) and m.attrs.get("content")]
            add(kind, "Page details", ["Name", "Value"], rows)
        elif kind == "tables":
            sections += read_tables(root)
        elif kind == "items":
            sections += read_items(root, base)
        if len(sections) == before:
            missing.append(kind)
    return {"title": title, "url": url, "sections": sections, "missing": missing}
