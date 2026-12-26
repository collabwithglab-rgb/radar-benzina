"""build_pages.py — Build-time Jinja2 page generator.

Usage:
    python scripts/build_pages.py

Reads scripts/pages.json, renders each template from scripts/_templates/,
writes output HTML to the path specified in pages.json.

Idempotent: running twice produces identical output.
No new dependencies: Jinja2 is already in requirements.txt.
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import re
import subprocess
import sys
from datetime import date as _date

try:
    from jinja2 import Environment, FileSystemLoader, StrictUndefined
except ImportError:
    print("ERROR: jinja2 not found. Run: pip install jinja2", file=sys.stderr)
    sys.exit(1)

ROOT = pathlib.Path(__file__).parent.parent
TEMPLATES_DIR = ROOT / "scripts" / "_templates"
PAGES_CONFIG = ROOT / "scripts" / "pages.json"
PATCHES_FILE = ROOT / "blog" / "patches.json"
ARTICLES_FILE = ROOT / "blog" / "articles.json"
RADARINO_DATA_DIR = ROOT / "scripts" / "radarino_data"

_MESI_IT = [
    "", "gen", "feb", "mar", "apr", "mag", "giu",
    "lug", "ago", "set", "ott", "nov", "dic",
]


def minify_css(text: str) -> str:
    """Minifica CSS in modo conservativo e idempotente.

    Protegge letterali stringa e url(...) con placeholder prima di compattare
    whitespace e punteggiatura. Non rimuove mai lo spazio prima di ':' nei
    selettori (es. '.a :hover') né lo spazio dopo 'and' nelle @media.
    """
    tokens: list[str] = []

    def _stash(val: str) -> str:
        idx = len(tokens)
        tokens.append(val)
        return f"\x00CSS_TOK_{idx}\x00"

    # 1. Rimuovi commenti /* ... */ solo fuori da stringhe e url(...)
    def _strip_comments(m: re.Match) -> str:
        if m.group(1) is not None:
            return _stash(m.group(1))
        return ""

    text = re.sub(
        r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|url\([^)]*\))|/\*[\s\S]*?\*/',
        _strip_comments,
        text,
    )
    # 2. Collassa whitespace in spazio singolo
    text = re.sub(r'[ \t\r\n]+', ' ', text)
    # 3. Rimuovi spazi attorno ai simboli strutturali CSS (MAI prima di ':')
    text = re.sub(r' *([{};,>~]) *', r'\1', text)
    text = re.sub(r': +', ':', text)
    # 4. Preserva spazio tra 'and' e '(' nelle @media query
    text = re.sub(r'\band\(', 'and (', text)
    # 5. Rimuovi ';' ridondante prima di '}'
    text = re.sub(r';\s*}', '}', text)
    text = text.strip()
    # 6. Ripristina stringhe e url(...)
    return re.sub(r'\x00CSS_TOK_(\d+)\x00', lambda m: tokens[int(m.group(1))], text)


def _format_date_it(iso_date: str) -> str:
    """Converte '2026-05-07' in '07 mag 2026'."""
    try:
        d = _date.fromisoformat(iso_date)
        return f"{d.day:02d} {_MESI_IT[d.month]} {d.year}"
    except Exception:
        return iso_date


def build_radarino_data() -> None:
    """Legge i frammenti JSON in scripts/radarino_data e li compila in un unico file JS."""
    if not RADARINO_DATA_DIR.exists():
        return
        
    combined_kb = {}
    combined_intents = []
    
    for json_file in sorted(RADARINO_DATA_DIR.glob("*.json")):
        try:
            data = json.loads(json_file.read_text(encoding="utf-8"))
            if "kb" in data:
                combined_kb.update(data["kb"])
            if "intents" in data:
                combined_intents.extend(data["intents"])
        except Exception as e:
            print(f"  ✗ Errore leggendo {json_file.name}: {e}", file=sys.stderr)
            
    output = {
        "kb": combined_kb,
        "intents": combined_intents,
        "patches": []
    }
    
    if PATCHES_FILE.exists():
        try:
            patches = json.loads(PATCHES_FILE.read_text(encoding="utf-8"))
            for p in patches:
                p["date_display"] = _format_date_it(p["date"])
            output["patches"] = patches
        except Exception as e:
            print(f"  ✗ Errore leggendo patches.json per radarino_data: {e}", file=sys.stderr)
    
    js_content = f"// File autogenerato da build_pages.py\nwindow.RadarinoData = {json.dumps(output, ensure_ascii=False)};\n"
    out_path = ROOT / "public" / "js" / "radarino_data.js"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if not out_path.exists() or out_path.read_text(encoding="utf-8") != js_content:
        out_path.write_text(js_content, encoding="utf-8", newline="\n")
    print(f"  ✓ {out_path.relative_to(ROOT)} generated (da {len(list(RADARINO_DATA_DIR.glob('*.json')))} file JSON).")


def _asset_version() -> str:
    """Short MD5 hash of all project CSS+JS. Changes only when assets change."""
    h = hashlib.md5()
    for d in (ROOT / "public" / "css", ROOT / "public" / "js"):
        for f in sorted(d.glob("*")):
            if f.name.startswith("_debug"):
                continue
            if f.suffix in (".css", ".js"):
                h.update(f.read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()[:8]


def _git_lastmod(rel_path: str, fallback: str) -> str:
    """Ritorna YYYY-MM-DD dell'ultimo commit git per rel_path, o fallback."""
    try:
        res = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", rel_path],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=5,
        )
        val = res.stdout.strip()
        if res.returncode == 0 and re.match(r"^\d{4}-\d{2}-\d{2}$", val):
            return val
    except Exception:
        pass
    return fallback


def build() -> None:
    config = json.loads(PAGES_CONFIG.read_text(encoding="utf-8"))

    # 1. Build Radarino Data PRIMA del calcolo asset_v
    build_radarino_data()

    # 2. Minificazione CSS PRIMA del calcolo asset_v (hash riflette i file finali serviti)
    css_dir = ROOT / "public" / "css"
    css_files = [
        "tokens.css", "base.css", "components.css", "pages.css",
        "tutorial.css", "hero.css", "support_assistant.css", "pwa-update.css",
    ]
    print("\nMinificazione CSS:")
    for css_name in css_files:
        css_path = css_dir / css_name
        if not css_path.exists():
            print(f"  ! {css_name} non trovato, skip.", file=sys.stderr)
            continue
        try:
            original = css_path.read_text(encoding="utf-8")
            minified = minify_css(original)
            original_kb = len(original.encode()) / 1024
            minified_kb = len(minified.encode()) / 1024
            saving_pct = int((1 - minified_kb / original_kb) * 100) if original_kb > 0 else 0
            if minified != original:
                css_path.write_text(minified, encoding="utf-8", newline="\n")
            print(f"  ✓ {css_name}: {original_kb:.1f} KB → {minified_kb:.1f} KB (-{saving_pct}%)")
        except Exception as exc:
            print(f"  ✗ {css_name}: minificazione fallita ({exc}), file invariato.", file=sys.stderr)

    env = Environment(
        loader=FileSystemLoader(str(TEMPLATES_DIR)),
        undefined=StrictUndefined,
        autoescape=False,
        keep_trailing_newline=True,
    )

    # 3. Calcola asset_v sugli asset già compilati e minificati (100% idempotente)
    asset_v = _asset_version()

    # 3b. Determina versione corrente e ultima patch da blog/patches.json (fallback core/config.py)
    latest_patch: dict | None = None
    patches_data: list[dict] = []
    if PATCHES_FILE.exists():
        patches_data = json.loads(PATCHES_FILE.read_text(encoding="utf-8"))
        if patches_data:
            latest_patch = dict(patches_data[0])
            latest_patch["date_display"] = _format_date_it(latest_patch.get("date", ""))

    if latest_patch and latest_patch.get("version"):
        app_version = str(latest_patch["version"])
    else:
        cfg_path = ROOT / "core" / "config.py"
        app_version = "1.0.0"
        if cfg_path.exists():
            m_ver = re.search(r'^VERSIONE\s*=\s*["\']([^"\']+)["\']', cfg_path.read_text(encoding="utf-8"), re.M)
            if m_ver:
                app_version = m_ver.group(1)

    # 3c. Genera public/version.json per il controllo aggiornamenti in-app (idempotente)
    version_payload = {
        "version": app_version,
        "build": asset_v,
        "date": latest_patch.get("date", "") if latest_patch else "",
        "date_display": latest_patch.get("date_display", "") if latest_patch else "",
        "id": latest_patch.get("id", f"patch-{app_version}") if latest_patch else f"patch-{app_version}",
        "title": latest_patch.get("title", f"Radar Benzina v{app_version}") if latest_patch else f"Radar Benzina v{app_version}",
        "radarino_msg": latest_patch.get("radarino_msg", "") if latest_patch else "",
        "excerpt": latest_patch.get("excerpt", "") if latest_patch else "",
        "changes": latest_patch.get("changes", []) if latest_patch else [],
        "url": f"/blog.html#{latest_patch.get('id', f'patch-{app_version}')}" if latest_patch else "/blog.html",
    }
    version_path = ROOT / "public" / "version.json"
    version_text = json.dumps(version_payload, ensure_ascii=False, indent=2) + "\n"
    if not version_path.exists() or version_path.read_text(encoding="utf-8") != version_text:
        version_path.write_text(version_text, encoding="utf-8", newline="\n")
    print(f"  ✓ public/version.json generated (v{app_version}, build={asset_v}).")

    # 3d. Aggiorna CACHE_NAME in public/sw.js con versione e build (idempotente)
    sw_path = ROOT / "public" / "sw.js"
    if sw_path.exists():
        sw_orig = sw_path.read_text(encoding="utf-8")
        new_cache_name = f"rb-cache-{app_version}-{asset_v}"
        sw_updated, count = re.subn(
            r"const\s+CACHE_NAME\s*=\s*'rb-cache-[^']*';",
            f"const CACHE_NAME = '{new_cache_name}';",
            sw_orig,
            count=1,
        )
        if count == 0:
            print("  ! CACHE_NAME non trovato in public/sw.js, skip.", file=sys.stderr)
        elif sw_updated != sw_orig:
            sw_path.write_text(sw_updated, encoding="utf-8", newline="\n")
            print(f"  ✓ public/sw.js CACHE_NAME → {new_cache_name}")

    built: list[str] = []
    errors: list[str] = []

    for page in config["pages"]:
        try:
            tmpl = env.get_template(page["template"])
            ctx = {k: v for k, v in page.items() if k not in ("template", "output")}
            ctx["asset_v"] = asset_v
            ctx["app_version"] = app_version

            # Inietta le patch notes e gli articoli solo per la pagina blog
            if page.get("slug") == "blog":
                if patches_data:
                    patches = [dict(p, date_display=_format_date_it(p["date"])) for p in patches_data]
                    ctx["patches"] = patches
                else:
                    ctx["patches"] = []

                if ARTICLES_FILE.exists():
                    articles = json.loads(ARTICLES_FILE.read_text(encoding="utf-8"))
                    for a in articles:
                        a["date_display"] = _format_date_it(a["date"])
                    ctx["articles"] = articles
                else:
                    ctx["articles"] = []

            rendered = tmpl.render(**ctx)

            out_path = ROOT / page["output"]
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(rendered, encoding="utf-8", newline="\n")
            built.append(f"  ✓ {page['output']}")
        except Exception as exc:
            errors.append(f"  ✗ {page.get('output', page.get('template'))}: {exc}")

    # ── Build individual article pages ──
    articles_list = []
    if ARTICLES_FILE.exists():
        articles_list = json.loads(ARTICLES_FILE.read_text(encoding="utf-8"))
        for art in articles_list:
            art_template = f"articoli/{art['id']}.html.j2"
            art_output = f"public{art['url']}"
            try:
                tmpl = env.get_template(art_template)
                art_ctx = {
                    "title": f"{art['title']} — Radar Benzina",
                    "description": art["excerpt"][:160],
                    "canonical_url": f"https://radar-benzina.vercel.app{art['url']}",
                    "og_type": "article",
                    "active_nav": "blog",
                    "use_search": False,
                    "asset_v": asset_v,
                    "app_version": app_version,
                    "base_path": "..",  # articoli/ is one level below public/
                    "article_title": art["title"],
                    "article_subtitle": art["excerpt"],
                    "article_date": art["date"],
                    "article_date_display": _format_date_it(art["date"]),
                    "breadcrumbs": [
                        {"name": "Home", "url": "https://radar-benzina.vercel.app/"},
                        {"name": "Blog", "url": "https://radar-benzina.vercel.app/blog.html"},
                        {"name": art["title"], "url": f"https://radar-benzina.vercel.app{art['url']}"}
                    ]
                }
                rendered = tmpl.render(**art_ctx)
                out_path = ROOT / art_output
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_text(rendered, encoding="utf-8", newline="\n")
                built.append(f"  ✓ {art_output}")
            except Exception as exc:
                errors.append(f"  ✗ {art_output}: {exc}")

    for line in built:
        print(line)

    if errors:
        for line in errors:
            print(line, file=sys.stderr)
        sys.exit(1)

    print(f"\n{len(built)} page(s) built successfully (asset_v={asset_v}).")

    sitemap_path = ROOT / "public" / "sitemap.xml"
    try:
        oggi = _date.today().isoformat()
        urls = []
        for p in config["pages"]:
            if "canonical_url" not in p:
                continue
            cf = p.get("changefreq", "weekly")
            if cf == "daily":
                lastmod = oggi
            else:
                lastmod = p.get("lastmod") or _git_lastmod(
                    f"scripts/_templates/{p['template']}", oggi
                )
            urls.append({
                'loc': p['canonical_url'],
                'lastmod': lastmod,
                'changefreq': cf,
                'priority': p.get('priority', '0.5'),
            })

        for a in articles_list:
            urls.append({
                'loc': f"https://radar-benzina.vercel.app{a['url']}",
                'lastmod': a['date'],
                'changefreq': 'monthly',
                'priority': '0.6',
            })

        xml_lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        ]
        for u in urls:
            xml_lines.append('  <url>')
            xml_lines.append(f"    <loc>{u['loc']}</loc>")
            xml_lines.append(f"    <lastmod>{u['lastmod']}</lastmod>")
            xml_lines.append(f"    <changefreq>{u['changefreq']}</changefreq>")
            xml_lines.append(f"    <priority>{u['priority']}</priority>")
            xml_lines.append('  </url>')
        xml_lines.append('</urlset>\n')

        sitemap_path.write_text('\n'.join(xml_lines), encoding='utf-8', newline="\n")
        print(f"  ✓ public/sitemap.xml generated.")
    except Exception as exc:
        print(f"  ✗ Failed to generate sitemap: {exc}", file=sys.stderr)


if __name__ == "__main__":
    build()
