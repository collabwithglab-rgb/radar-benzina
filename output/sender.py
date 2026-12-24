"""
output/sender.py — Generazione output Radar Benzina.

Contiene:
- genera_html(): renderizza template Jinja2 con dati report
- aggiorna_storico(): UPSERT storico.csv con medie giornaliere
- aggiorna_storico_stazioni(): salva dati per-stazione (fase 1 badge affidabilità)
- salva_index_html(): salvataggio HTML per GitHub Pages (CID → base64)
- salva_data_json(): public/data.json (aggregati per il frontend)
- salva_sicilia_completa(): public/sicilia_completa.json (ricerca globale)

Il nome del modulo è storico: fino alla v6 inviava anche il report via email.
"""

import base64
import io
import json
import logging
import math
import re
import time
from pathlib import Path
from types import SimpleNamespace

import pandas as pd
from jinja2 import Environment, FileSystemLoader

from core.config import (
    VERSIONE, TIMEZONE,
    STORICO_FILE, STORICO_STAZIONI_FILE,
    STORICO_MEDIE_GIORNI, STORICO_STAZIONI_GIORNI,
    INDEX_HTML_FILE, SITE_DATA_FILE, SITE_SICILIA_FILE,
    SITE_STORICO_GIORNI,
    COLORI, FONT,
    OSM_CACHE_FILE, OSM_CACHE_TTL_DAYS, OSM_RAGGIO_M,
    get_config,
)
from core.utils import fmt_media, fsync_rename

log = logging.getLogger("radar_benzina")

# template.html contiene ancora il link "Disiscriviti" del vecchio report email:
# ora porta all'articolo che spiega la chiusura della newsletter.
_UNSUB_PLACEHOLDER = "__UNSUB_URL__"
_URL_ADDIO_NEWSLETTER = "https://radar-benzina.vercel.app/articoli/addio-newsletter.html"

# ──────────────────────────────────────────────────────────────────────────────
# GENERAZIONE HTML
# ──────────────────────────────────────────────────────────────────────────────

def _minifica_html(html: str) -> str:
    """Minificazione HTML — rimuove whitespace superfluo."""
    html = re.sub(r">\s+<", "><", html)
    html = re.sub(r"\n[ \t]+", "\n", html)
    return html.strip()


def genera_html(report: dict) -> str:
    """
    Renderizza template.html con i dati del report.
    autoescape=False: il template usa | e manualmente sui campi utente.
    NOTA: autoescape=True romperebbe il FONT che contiene singoli apici.
    """
    class _Row:
        """Accesso attr-style ai record dict — usato nel template Jinja2."""
        __slots__ = ("_d",)
        def __init__(self, d: dict):
            self._d = d
        def __getattr__(self, k: str):
            val = self._d.get(k, "")
            if val == "" and k not in self._d:
                log.debug(
                    "_Row: attributo '%s' non trovato nel record "
                    "(idimpianto=%s) — restituito ''.",
                    k, self._d.get("idimpianto", "?"),
                )
            return val

    def _wrap(records: list[dict]) -> list["_Row"]:
        return [_Row(r) for r in records]

    # Il template vive nella root del progetto (accanto a main.py)
    template_dir = Path(__file__).parent.parent
    env  = Environment(loader=FileSystemLoader(str(template_dir)), autoescape=False)
    tmpl = env.get_template("template.html")

    ctx = {
        "orario":          report["orario"],
        "media_b":         fmt_media(report["media_b"]),
        "media_d":         fmt_media(report["media_d"]),
        "media_naz_b":     fmt_media(report.get("media_naz_b")),
        "media_naz_d":     fmt_media(report.get("media_naz_d")),
        "top3_b":          _wrap(report["top3_b"]),
        "top3_d":          _wrap(report["top3_d"]),
        "zone": [
            {
                "nome":    z["nome"],
                "benzina": _wrap(z["benzina"]),
                "gasolio": _wrap(z["gasolio"]),
            }
            for z in report.get("zone", [])
        ],
        "col_self":        report["col_self"],
        "C":               SimpleNamespace(**COLORI),
        "FONT":            FONT,
        "versione":        VERSIONE,
        "mostra_grafico":  report.get("grafico_disponibile", True),
        "mostra_avviso_clipping": len(report.get("zone", [])) > 22,
        "dati_mimit_giorni_fa": report.get("dati_mimit_giorni_fa"),
        "data_ultimo_mimit": report.get("data_ultimo_mimit"),
        "mimit_stale": report.get("mimit_stale", False),
        "risparmio_b":  report.get("risparmio_b"),
        "risparmio_d":  report.get("risparmio_d"),
        "miglior_b":    report.get("miglior_b"),
        "miglior_d":    report.get("miglior_d"),
        "trend_txt":    report.get("trend_txt"),
        "trend_icon":   report.get("trend_icon"),
        "trend_b_txt":  report.get("trend_b_txt"),
        "trend_b_pct":  report.get("trend_b_pct"),
        "trend_b_emoji": report.get("trend_b_emoji", ""),
        "trend_d_txt":  report.get("trend_d_txt"),
        "trend_d_pct":  report.get("trend_d_pct"),
        "trend_d_emoji": report.get("trend_d_emoji", ""),
        "diff_b":       report.get("diff_b"),
        "diff_d":       report.get("diff_d"),
        # Placeholder sostituito in salva_index_html()
        "unsub_url":    _UNSUB_PLACEHOLDER,
    }

    html = tmpl.render(**ctx)
    return _minifica_html(html)


# ──────────────────────────────────────────────────────────────────────────────
# STORICO PREZZI GIORNALIERO
# ──────────────────────────────────────────────────────────────────────────────

def aggiorna_storico(media_b: float, media_d: float) -> pd.DataFrame:
    """
    UPSERT su storico.csv — scrittura atomica con fsync.
    Mantiene solo le ultime STORICO_MEDIE_GIORNI righe (rolling window).
    """
    oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()
    if STORICO_FILE.exists():
        df_st = pd.read_csv(STORICO_FILE, dtype=str)
        df_st.columns = df_st.columns.str.strip().str.lower()
        if "data" not in df_st.columns:
            log.warning("storico.csv privo di colonna 'data' — reinizializzato.")
            df_st = pd.DataFrame(columns=["data", "benzina", "gasolio"])
    else:
        df_st = pd.DataFrame(columns=["data", "benzina", "gasolio"])

    df_st["data"] = pd.to_datetime(df_st["data"], errors="coerce")
    df_st = df_st.dropna(subset=["data"])
    df_st = df_st[df_st["data"].dt.date.astype(str) != oggi]
    dupes = df_st.duplicated(subset=["data"]).sum()
    if dupes:
        log.warning("storico.csv: %d righe duplicate per date passate — rimosse (keep='last').", dupes)
        df_st = df_st.drop_duplicates(subset=["data"], keep="last")

    nuova_riga = pd.DataFrame([{
        "data":    oggi,
        "benzina": f"{media_b:.4f}" if pd.notna(media_b) else "",
        "gasolio": f"{media_d:.4f}" if pd.notna(media_d) else "",
    }])
    df_st = pd.concat([df_st, nuova_riga], ignore_index=True)
    df_st["data"] = pd.to_datetime(df_st["data"], errors="coerce")
    df_st = df_st.dropna(subset=["data"]).sort_values("data").tail(STORICO_MEDIE_GIORNI).copy()

    df_disco = df_st.copy()
    df_disco["data"] = df_disco["data"].dt.date.astype(str)
    try:
        tmp = STORICO_FILE.with_suffix(".tmp")
        df_disco.to_csv(tmp, index=False)
        fsync_rename(tmp, STORICO_FILE)
        log.info(
            "Storico aggiornato: %d righe in %s (ultima data: %s).",
            len(df_st), STORICO_FILE, oggi,
        )
    except Exception as e:
        log.error("Storico medie: errore scrittura %s — %s (il grafico usa dati in memoria).", STORICO_FILE, e)
    df_st["benzina"] = pd.to_numeric(df_st["benzina"], errors="coerce")
    df_st["gasolio"] = pd.to_numeric(df_st["gasolio"], errors="coerce")
    return df_st


# ──────────────────────────────────────────────────────────────────────────────
# STORICO PER-STAZIONE (Fase 1 — badge affidabilità)
# ──────────────────────────────────────────────────────────────────────────────

def aggiorna_storico_stazioni(report: dict, df: pd.DataFrame | None = None) -> None:
    """
    Salva i dati per-stazione in storico_stazioni.json (rolling 90 giorni).

    v6.17.0 (T07/B3): traccia TUTTE le stazioni Sicilia presenti nel df.
    Prima copriva solo top3 + comuni in zone_interesse, lasciando il 70-80%
    delle stazioni siciliane fuori dal temporal check. Ora la copertura è
    completa: ogni errore di data-entry MIMIT in qualunque comune siciliano
    può essere catturato dal check di consistenza temporale (step 11b).

    Formato:
    {
      "2026-03-26": {
        "52345_B": {"p": 1.659, "i": false},
        "52345_G": {"p": 1.559, "i": false},
        ...
      },
      "2026-03-25": { ... }
    }

    Chiave stazione = "idimpianto_B" o "idimpianto_G" (dedup naturale).
    Rolling window: ad ogni run le date > STORICO_STAZIONI_GIORNI vengono eliminate.
    Scrittura atomica con fsync per prevenire corruzione.
    """
    oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()

    # ── 1. Raccogli stazioni dal report (top3 + zone top3) ──
    stazioni_oggi: dict[str, dict] = {}

    def _aggiungi(records: list[dict], carburante: str) -> None:
        """Estrae idimpianto + prezzo + incerto da una lista di record."""
        for r in records:
            # I record possono essere dict o _Row objects
            if hasattr(r, "_d"):
                r = r._d  # unwrap _Row
            id_imp = str(r.get("idimpianto", "")).strip()
            if not id_imp:
                continue
            prezzo = r.get("prezzo")
            if prezzo is None:
                continue
            try:
                prezzo_val = float(prezzo)
                if not math.isfinite(prezzo_val):
                    continue
                prezzo_f = round(prezzo_val, 3)
            except (ValueError, TypeError):
                continue
            incerto = bool(r.get("incerto", False))
            chiave = f"{id_imp}_{carburante}"
            stazioni_oggi[chiave] = {"p": prezzo_f, "i": incerto}

    # Top3 Sicilia
    _aggiungi(report.get("top3_b", []), "B")
    _aggiungi(report.get("top3_d", []), "G")

    # Zone locali (top3 per zona)
    for zona in report.get("zone", []):
        _aggiungi(zona.get("benzina", []), "B")
        _aggiungi(zona.get("gasolio", []), "G")

    # ── 1b. Traccia TUTTE le stazioni Sicilia presenti nel df (T07/B3) ──
    # Il df arriva post processa_dati: già filtrato per bounding box Sicilia
    # (step 9), già deduplicato (step 7) e con flag incerto popolato.
    # Copertura completa abilita il temporal check su tutta la regione.
    if df is not None and not df.empty:
        n_aggiunte = 0
        for _, row in df.iterrows():
            id_imp = str(row["idimpianto"]).strip()
            if not id_imp:
                continue
            prezzo = row["prezzo"]
            if pd.isna(prezzo):
                continue
            try:
                prezzo_val = float(prezzo)
                if not math.isfinite(prezzo_val):
                    continue
                prezzo_f = round(prezzo_val, 3)
            except (TypeError, ValueError):
                continue
            incerto = bool(row["incerto"])
            desc = str(row.get("desccarburante", "")).lower()
            carb = "B" if "benzina" in desc else "G"
            chiave = f"{id_imp}_{carb}"
            if chiave not in stazioni_oggi:
                stazioni_oggi[chiave] = {"p": prezzo_f, "i": incerto}
                n_aggiunte += 1
        if n_aggiunte:
            log.info(
                "Storico stazioni: aggiunte %d stazioni extra da df Sicilia completo "
                "(tracking full-region per temporal check).",
                n_aggiunte,
            )

    if not stazioni_oggi:
        log.warning("Storico stazioni: nessuna stazione da salvare — skip.")
        return

    # ── 2. Carica storico esistente ──
    storico: dict[str, dict] = {}
    if STORICO_STAZIONI_FILE.exists():
        try:
            raw = STORICO_STAZIONI_FILE.read_text(encoding="utf-8")
            storico = json.loads(raw) if raw.strip() else {}
            if not isinstance(storico, dict):
                log.warning("storico_stazioni.json non è un dict — reinizializzato.")
                storico = {}
        except (json.JSONDecodeError, Exception) as e:
            log.warning("storico_stazioni.json corrotto (%s) — reinizializzato.", e)
            storico = {}

    # ── 3. UPSERT oggi (sovrascrive se doppio run) ──
    storico[oggi] = stazioni_oggi

    # ── 4. Purga date oltre STORICO_STAZIONI_GIORNI ──
    date_ordinate = sorted(storico.keys(), reverse=True)
    if len(date_ordinate) > STORICO_STAZIONI_GIORNI:
        date_da_rimuovere = date_ordinate[STORICO_STAZIONI_GIORNI:]
        for d in date_da_rimuovere:
            del storico[d]
        log.info(
            "Storico stazioni: purgate %d date oltre i %d giorni.",
            len(date_da_rimuovere), STORICO_STAZIONI_GIORNI,
        )

    # ── 5. Scrittura atomica ──
    try:
        tmp = STORICO_STAZIONI_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(storico, separators=(",", ":"), allow_nan=False), encoding="utf-8")
        fsync_rename(tmp, STORICO_STAZIONI_FILE)
        log.info(
            "Storico stazioni aggiornato: %d stazioni oggi, %d giorni in archivio (%d byte).",
            len(stazioni_oggi), len(storico),
            STORICO_STAZIONI_FILE.stat().st_size,
        )
    except Exception as e:
        log.error("Storico stazioni: errore scrittura — %s", e)


# ──────────────────────────────────────────────────────────────────────────────
# GITHUB PAGES — index.html
# ──────────────────────────────────────────────────────────────────────────────

def salva_index_html(corpo_html: str, grafico: io.BytesIO | None) -> None:
    """
    Salva l'HTML del report come index.html per GitHub Pages.
    Il riferimento CID del grafico nel template viene sostituito con
    un data URI base64 (funziona nei browser).
    """
    html_web = corpo_html.replace(_UNSUB_PLACEHOLDER, _URL_ADDIO_NEWSLETTER)

    if grafico is not None:
        try:
            img_bytes = grafico.getvalue()
            b64       = base64.b64encode(img_bytes).decode("ascii")
            data_uri  = f"data:image/png;base64,{b64}"
            html_web  = html_web.replace("cid:grafico_trend", data_uri)
            log.info(
                "Grafico convertito in data URI base64 per index.html (%d byte → %d char).",
                len(img_bytes), len(b64),
            )
        except Exception as e:
            log.warning("Conversione grafico base64 fallita: %s — index.html senza grafico.", e)

    # Scrittura atomica
    try:
        tmp = INDEX_HTML_FILE.with_suffix(".tmp")
        tmp.write_text(html_web, encoding="utf-8")
        fsync_rename(tmp, INDEX_HTML_FILE)
        log.info("Salvato %s per GitHub Pages (%d byte).", INDEX_HTML_FILE, len(html_web.encode("utf-8")))
    except Exception as e:
        log.error("Errore scrittura %s — %s.", INDEX_HTML_FILE, e)


# ──────────────────────────────────────────────────────────────────────────────
# FUNZIONI HELPER — serializzazione NaN-safe per JSON frontend
# ──────────────────────────────────────────────────────────────────────────────

def _safe_float(val, decimals=4):
    """Converte a float arrotondato, None se NaN/Inf/None."""
    if val is None:
        return None
    try:
        f = float(val)
        return round(f, decimals) if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _clean_station(rec: dict) -> dict:
    """Estrae i campi utili da un record stazione, NaN-safe."""
    return {
        "prezzo":     _safe_float(rec.get("prezzo"), 4),
        "bandiera":   str(rec.get("bandiera", "")),
        "indirizzo":  str(rec.get("indirizzo", "")),
        "comune":     str(rec.get("comune", "")),
        "lat":        _safe_float(rec.get("latitudine"), 7),
        "lon":        _safe_float(rec.get("longitudine"), 7),
        "incerto":    bool(rec.get("incerto", False)),
        "osm_ok":     rec.get("osm_ok") if rec.get("osm_ok") is not None else None,
        "affidabile": bool(rec.get("affidabile", False)),
        "giorni_fa":  int(rec["giorni_fa"]) if rec.get("giorni_fa") is not None and pd.notna(rec.get("giorni_fa")) else None,
    }


def _atomic_json_write(path: Path, data: dict) -> None:
    """Scrittura atomica JSON con fsync (rifiuta NaN/Infinity)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
        encoding="utf-8",
    )
    fsync_rename(tmp, path)


def _osm_cache_load_passive() -> dict:
    """
    Legge la cache OSM per lookup passivo (zero API call).
    Usata da salva_sicilia_completa() per arricchire le stazioni
    con osm_ok senza effettuare nuove query Overpass.
    """
    if not OSM_CACHE_FILE.exists():
        return {}
    try:
        data = json.loads(OSM_CACHE_FILE.read_text(encoding="utf-8"))
        cutoff = time.time() - OSM_CACHE_TTL_DAYS * 86400
        return {k: v for k, v in data.items() if v.get("ts", 0) >= cutoff}
    except Exception:
        return {}


# ──────────────────────────────────────────────────────────────────────────────
# SITE DATA JSON — dati strutturati per il frontend (public/data.json)
# ──────────────────────────────────────────────────────────────────────────────

def salva_data_json(report: dict, df_storico: pd.DataFrame | None) -> None:
    """
    Genera public/data.json con tutti i dati necessari al frontend.

    Contiene: timestamp, medie Sicilia e nazionali, top3 reali,
    trend, risparmio, storico 90gg per il grafico.
    Scrittura atomica con fsync per prevenire corruzione.
    """
    now = pd.Timestamp.now(tz=TIMEZONE)

    # Storico: prende fino a SITE_STORICO_GIORNI (90) dal file esistente
    # poi aggiunge/aggiorna il giorno corrente. Auto-pulizia rolling.
    # Include medie nazionali per il grafico comparativo Sicilia vs Italia.
    naz_oggi = {
        "naz_benzina": _safe_float(report.get("media_naz_b")),
        "naz_gasolio": _safe_float(report.get("media_naz_d")),
    }
    storico_lista = _build_storico_90(df_storico, naz_oggi)

    data = {
        "aggiornato":    now.isoformat(),
        "orario":        report.get("orario", ""),
        "run_hash":      report.get("run_hash"),
        "medie": {
            "benzina":     _safe_float(report.get("media_b")),
            "gasolio":     _safe_float(report.get("media_d")),
            "n_stazioni_benzina": report.get("n_stazioni_b"),
            "n_stazioni_gasolio": report.get("n_stazioni_d"),
            "naz_benzina": _safe_float(report.get("media_naz_b")),
            "naz_gasolio": _safe_float(report.get("media_naz_d")),
        },
        "top3_benzina":            [_clean_station(r) for r in report.get("top3_b", [])],
        "top3_gasolio":            [_clean_station(r) for r in report.get("top3_d", [])],
        "top3_benzina_affidabile": [_clean_station(r) for r in report.get("top3_b_aff", [])],
        "top3_gasolio_affidabile": [_clean_station(r) for r in report.get("top3_d_aff", [])],
        "zone": [
            {
                "nome": z["nome"],
                "benzina": [_clean_station(r) for r in z.get("benzina", [])],
                "gasolio": [_clean_station(r) for r in z.get("gasolio", [])],
            }
            for z in report.get("zone", [])
        ],
        "trend": {
            "testo":       report.get("trend_txt"),
            "icona":       report.get("trend_icon"),
            "benzina_pct": _safe_float(report.get("trend_b_pct"), 1),
            "gasolio_pct": _safe_float(report.get("trend_d_pct"), 1),
        },
        "risparmio": {
            "benzina": _safe_float(report.get("risparmio_b"), 2),
            "gasolio": _safe_float(report.get("risparmio_d"), 2),
        },
        "mimit": {
            "giorni_fa":    report.get("dati_mimit_giorni_fa"),
            "data_ultimo":  report.get("data_ultimo_mimit"),
            "stale":        report.get("mimit_stale", False),
        },
        "storico": storico_lista,
        "versione": VERSIONE,
    }

    try:
        _atomic_json_write(SITE_DATA_FILE, data)
        log.info(
            "Salvato %s per il frontend (%d byte).",
            SITE_DATA_FILE, SITE_DATA_FILE.stat().st_size,
        )
    except Exception as e:
        log.error("Errore scrittura %s — %s.", SITE_DATA_FILE, e)


def _build_storico_90(
    df_storico: pd.DataFrame | None,
    naz_oggi: dict[str, float | None] | None = None,
) -> list[dict]:
    """
    Costruisce lo storico a 90 giorni per il frontend.

    Strategia: legge lo storico esistente dal data.json precedente (se esiste),
    poi fa merge con i dati correnti dal df_storico (30gg dal CSV).
    Mantiene solo gli ultimi SITE_STORICO_GIORNI giorni. Manutenzione zero.
    Include medie nazionali (naz_benzina, naz_gasolio) per il grafico comparativo.
    """
    storico_map: dict[str, dict] = {}

    # 1. Carica storico precedente da data.json (se esiste)
    if SITE_DATA_FILE.exists():
        try:
            old = json.loads(SITE_DATA_FILE.read_text(encoding="utf-8"))
            for entry in old.get("storico", []):
                d = entry.get("data")
                if d:
                    storico_map[d] = {
                        "data": d,
                        "benzina": entry.get("benzina"),
                        "gasolio": entry.get("gasolio"),
                        "naz_benzina": entry.get("naz_benzina"),
                        "naz_gasolio": entry.get("naz_gasolio"),
                    }
        except Exception as e:
            log.warning("Storico 90gg: data.json precedente non leggibile (%s) — si riparte dal df_storico.", e)

    # 2. Merge/aggiorna con dati correnti (sovrascrive se stessa data)
    if df_storico is not None and not df_storico.empty:
        for _, row in df_storico.iterrows():
            data_str = row["data"]
            if hasattr(data_str, "strftime"):
                data_str = data_str.strftime("%Y-%m-%d")
            data_str = str(data_str)
            existing = storico_map.get(data_str, {})
            storico_map[data_str] = {
                "data":    data_str,
                "benzina": _safe_float(row.get("benzina")),
                "gasolio": _safe_float(row.get("gasolio")),
                "naz_benzina": existing.get("naz_benzina"),
                "naz_gasolio": existing.get("naz_gasolio"),
            }

    # 3. Aggiorna il giorno corrente con le medie nazionali di oggi
    if naz_oggi:
        oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()
        target_key = oggi if oggi in storico_map else (max(storico_map.keys()) if storico_map else None)
        if target_key is not None:
            storico_map[target_key]["naz_benzina"] = naz_oggi.get("naz_benzina")
            storico_map[target_key]["naz_gasolio"] = naz_oggi.get("naz_gasolio")

    # 4. Ordina e taglia a SITE_STORICO_GIORNI
    ordinato = sorted(storico_map.values(), key=lambda x: x["data"])
    return ordinato[-SITE_STORICO_GIORNI:]


# ──────────────────────────────────────────────────────────────────────────────
# SICILIA COMPLETA — tutte le stazioni per la ricerca globale del sito
# ──────────────────────────────────────────────────────────────────────────────

def salva_sicilia_completa(
    df: pd.DataFrame,
    affidabili: dict[str, bool] | None = None,
    run_hash: str | None = None,
) -> None:
    """
    Genera public/sicilia_completa.json con TUTTE le stazioni siciliane
    dal dataset odierno. Serve SOLO al frontend per la ricerca globale.

    NOTA IMPORTANTE — Divergenza by design con data.json:
    questo file include anche le stazioni marcate INCERTO (con flag),
    mentre data.json contiene SOLO i valori aggregati già filtrati.
    Il flag `include_incerto: true` al top-level lo esplicita:
    il frontend NON deve ricalcolare top3/medie da qui.

    Parametri:
      df         — DataFrame post processa_dati() (contiene giorni_fa come
                   colonna int64, calcolata una sola volta nello step 8c).
      affidabili — mapping {idimpianto_B|G: True} dal report.
      run_hash   — fingerprint di run (identico a data.json).
    """
    cfg = get_config()
    now = pd.Timestamp.now(tz=TIMEZONE)

    df_sicilia = df[df["provincia"].astype(str).str.strip().str.upper().isin(cfg.province_sicilia)]

    if df_sicilia.empty:
        log.warning("Nessuna stazione siciliana trovata per sicilia_completa.json.")
        return

    # Lookup passivo OSM dalla cache (zero API call)
    osm_cache = _osm_cache_load_passive()
    if affidabili is None:
        affidabili = {}

    def _giorni_fa_pulito(val) -> int | None:
        if val is None or pd.isna(val):
            return None
        try:
            return int(val)
        except (TypeError, ValueError):
            return None

    stazioni = []
    for _, row in df_sicilia.iterrows():
        prezzo_val = _safe_float(row["prezzo"], 4)
        if prezzo_val is None:
            continue

        carburante = "benzina" if "benzina" in str(row.get("desccarburante", "")).lower() else "gasolio"
        id_imp = str(row.get("idimpianto", "")).strip()
        chiave_aff = f"{id_imp}_{'B' if carburante == 'benzina' else 'G'}"

        # OSM: lookup passivo dalla cache (lat,lon,raggio → osm_ok)
        osm_ok_val = None
        lat_val = _safe_float(row.get("latitudine"), 7)
        lon_val = _safe_float(row.get("longitudine"), 7)
        if lat_val is not None and lon_val is not None:
            osm_key = f"{lat_val:.4f},{lon_val:.4f},{OSM_RAGGIO_M}"
            cached = osm_cache.get(osm_key)
            if cached is not None:
                osm_ok_val = cached.get("osm_ok")

        stazioni.append({
            "id":         id_imp,
            "prezzo":     prezzo_val,
            "carburante": carburante,
            "bandiera":   str(row.get("bandiera", "")),
            "indirizzo":  str(row.get("indirizzo", "")),
            "comune":     str(row.get("comune", "")),
            "provincia":  str(row.get("provincia", "")),
            "lat":        lat_val,
            "lon":        lon_val,
            "incerto":    bool(row.get("incerto", False)),
            "affidabile": chiave_aff in affidabili,
            "osm_ok":     osm_ok_val,
            "giorni_fa":  _giorni_fa_pulito(row.get("giorni_fa")),
        })

    data = {
        "aggiornato":      now.isoformat(),
        "totale":          len(stazioni),
        "include_incerto": True,
        "run_hash":        run_hash,
        "versione":        VERSIONE,
        "stazioni":        stazioni,
    }

    try:
        _atomic_json_write(SITE_SICILIA_FILE, data)
        log.info(
            "Salvato %s: %d stazioni (%d byte).",
            SITE_SICILIA_FILE, len(stazioni), SITE_SICILIA_FILE.stat().st_size,
        )
    except Exception as e:
        log.error("Errore scrittura %s — %s.", SITE_SICILIA_FILE, e)
