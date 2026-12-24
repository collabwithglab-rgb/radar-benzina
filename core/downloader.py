"""
core/downloader.py — Download e cache dei CSV MIMIT.

Contiene:
- Cache locale con validazione (dimensione, età)
- Retry con backoff esponenziale + jitter
- Fallback URL automatico (MISE → MIMIT)
- Parser CSV MIMIT (rilevamento separatore, pulizia header)
- Download parallelo prezzi + anagrafica
"""

import concurrent.futures
import csv
import http.client
import io
import logging
import random
import re
import time
import urllib.request
from pathlib import Path
from urllib.error import HTTPError, URLError

import pandas as pd

from core.config import (
    CACHE_DIR, CACHE_MIN_BYTES, CACHE_SCADENZA_ORE,
    HTTP_TIMEOUT_SEC, RETRY_DELAY_BASE, RETRY_MAX_TENTATIVI,
    URL_PREZZI, URL_PREZZI_FALLBACK,
    URL_ANAGRAFICA, URL_ANAGRAFICA_FALLBACK,
    VERSIONE, DownloadError, DataValidationError,
)

# Oltre questa % di righe scartate nel parser CSV, si assume corruzione
# strutturale del file MIMIT e si interrompe la pipeline.
_BAD_LINES_MAX_PCT = 5.0
from core.utils import fsync_rename

log = logging.getLogger("radar_benzina")

# ──────────────────────────────────────────────────────────────────────────────
# CACHE LOCALE
# ──────────────────────────────────────────────────────────────────────────────

def _nome_cache(url: str) -> Path:
    """Deriva il path di cache dal nome del file nell'URL."""
    return CACHE_DIR / url.rstrip("/").split("/")[-1]


def _cache_valida(percorso: Path) -> bool:
    """
    Controlla validità cache: esistenza, dimensione minima, età.
    Un file < CACHE_MIN_BYTES è quasi certamente una pagina di errore HTML,
    non il CSV MIMIT (che supera sempre 500 KB).
    """
    if CACHE_SCADENZA_ORE <= 0 or not percorso.exists():
        return False
    try:
        st = percorso.stat()
    except OSError:
        return False
    if st.st_size < CACHE_MIN_BYTES:
        log.warning(
            "Cache %s troppo piccola (%d byte < %d) — corrotta, ricarico.",
            percorso.name, st.st_size, CACHE_MIN_BYTES,
        )
        return False
    return (time.time() - st.st_mtime) < CACHE_SCADENZA_ORE * 3600

# ──────────────────────────────────────────────────────────────────────────────
# DOWNLOAD CON RETRY
# ──────────────────────────────────────────────────────────────────────────────

_NETWORK_ERRORS = (URLError, http.client.HTTPException, OSError)


def _scarica_testo_con_retry(url: str, fallback_url: str | None = None) -> str:
    """
    Retry con backoff esponenziale + jitter. Usa urllib (battle-tested):
    gestisce SSL, gzip/deflate, chunked encoding, redirect.
    """
    urls_da_provare = [url] + ([fallback_url] if fallback_url else [])

    for url_tentativo in urls_da_provare:
        delay = RETRY_DELAY_BASE
        for tentativo in range(1, RETRY_MAX_TENTATIVI + 1):
            try:
                req = urllib.request.Request(
                    url_tentativo,
                    headers={
                        "User-Agent": f"RadarBenzina/{VERSIONE}",
                        "Accept-Encoding": "identity",
                    },
                )
                with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SEC) as resp:
                    raw = resp.read()
                    try:
                        contenuto = raw.decode("utf-8-sig")
                    except UnicodeDecodeError:
                        contenuto = raw.decode("latin1")
                if url_tentativo != url:
                    log.warning(
                        "URL primario irraggiungibile — dati dal fallback: %s",
                        url_tentativo,
                    )
                return contenuto
            except _NETWORK_ERRORS as e:
                if tentativo == RETRY_MAX_TENTATIVI:
                    log.warning("URL %s — tutti i tentativi falliti: %s", url_tentativo, e)
                    break
                attesa = delay + random.uniform(0, 1)
                log.warning(
                    "Tentativo %d/%d su %s fallito (%s). Ritento tra %.1f s...",
                    tentativo, RETRY_MAX_TENTATIVI, url_tentativo, type(e).__name__, attesa,
                )
                time.sleep(attesa)
                delay *= 2

    raise DownloadError(
        f"Download fallito su tutti gli URL dopo {RETRY_MAX_TENTATIVI} tentativi ciascuno."
    )

# ──────────────────────────────────────────────────────────────────────────────
# CACHE + RETE
# ──────────────────────────────────────────────────────────────────────────────

def _testo_da_cache_o_rete(url: str, fallback_url: str | None = None) -> str:
    """Cache CSV con scrittura atomica + fsync."""
    percorso = _nome_cache(url)
    if _cache_valida(percorso):
        log.info(
            "Cache valida: %s (%.0f min fa)",
            percorso.name, (time.time() - percorso.stat().st_mtime) / 60,
        )
        raw_cache = percorso.read_bytes()
        try:
            return raw_cache.decode("utf-8-sig")
        except UnicodeDecodeError:
            return raw_cache.decode("latin1")

    log.info("Scaricamento da rete: %s", url)
    testo = _scarica_testo_con_retry(url, fallback_url)

    if CACHE_SCADENZA_ORE > 0:
        try:
            CACHE_DIR.mkdir(exist_ok=True)
            tmp = percorso.with_suffix(".tmp")
            tmp.write_text(testo, encoding="utf-8")
            fsync_rename(tmp, percorso)
            log.info("Salvato in cache: %s", percorso)
        except Exception as e:
            log.warning("Cache non salvata (%s) — i dati scaricati verranno usati comunque.", e)
    return testo

# ──────────────────────────────────────────────────────────────────────────────
# PARSER CSV MIMIT
# ──────────────────────────────────────────────────────────────────────────────

_RE_PROVINCIA = re.compile(r"[A-Za-z]{2}")


def _pulisci_virgolette(valore: object) -> object:
    """Toglie le virgolette che racchiudono il campo e quelle raddoppiate."""
    if not isinstance(valore, str) or '"' not in valore:
        return valore
    v = valore.strip()
    if len(v) >= 2 and v[0] == v[-1] == '"':
        v = v[1:-1]
    return v.replace('""', '"').strip()


def _ricomponi_riga_anagrafica(campi: list[str]) -> list[str] | None:
    """
    Alcuni impianti hanno il separatore "|" dentro il nome: la riga ha colonne in
    più. I primi 4 campi e gli ultimi 5 (indirizzo, comune, provincia, lat, lon)
    sono riconoscibili dalla posizione: l'eccedenza torna nel nome impianto.
    Restituisce None se la riga non è riconoscibile con certezza.
    """
    if len(campi) <= 10 or not _RE_PROVINCIA.fullmatch(campi[-3].strip()):
        return None
    try:
        float(campi[-2]), float(campi[-1])
    except ValueError:
        return None
    return campi[:4] + [" ".join(c.strip() for c in campi[4:-5])] + campi[-5:]


def _parse_csv_mimit(testo: str) -> pd.DataFrame:
    """
    Separatore rilevato sulla riga header (idx) via conteggio "|" vs ";".
    Gestisce file con righe spazzatura prima dell'header (es. copyright).
    Conta e logga le righe scartate per trasparenza.

    Le virgolette sono testo normale (QUOTE_NONE): il MIMIT non le usa per
    racchiudere i campi, e una sola virgoletta aperta e mai chiusa farebbe
    sparire tutti gli impianti fino alla virgoletta successiva.
    """
    linee = testo.splitlines()
    idx = None
    for i, linea in enumerate(linee[:15]):
        if "idimpianto" in linea.lower():
            idx = i
            break
    if idx is None:
        raise DataValidationError("Header MIMIT non trovato nelle prime 15 righe del CSV")
    header = linee[idx] if idx < len(linee) else ""
    sep = "|" if header.count("|") > header.count(";") else ";"

    n_colonne = header.count(sep) + 1
    e_anagrafica = n_colonne == 10 and "latitudine" in header.lower()
    ricomposte = 0
    if e_anagrafica:
        for i in range(idx + 1, len(linee)):
            if linee[i].count(sep) >= n_colonne:
                riga = _ricomponi_riga_anagrafica(linee[i].split(sep))
                if riga is not None:
                    linee[i] = sep.join(riga)
                    ricomposte += 1

    bad_lines_count = 0

    def _conta_bad_line(bad_line):
        nonlocal bad_lines_count
        bad_lines_count += 1
        return None

    try:
        df = pd.read_csv(
            io.StringIO("\n".join(linee[idx:])),
            sep=sep, on_bad_lines=_conta_bad_line, dtype=str,
            engine="python", quoting=csv.QUOTE_NONE, index_col=False,
        )
    except (pd.errors.ParserError, pd.errors.EmptyDataError) as exc:
        raise DataValidationError(f"CSV MIMIT illeggibile o vuoto: {exc}") from exc
    df.columns = df.columns.str.strip().str.lower().str.replace(" ", "_")
    for col in df.columns:
        df[col] = df[col].map(_pulisci_virgolette)
    if ricomposte:
        log.info("  -> %d righe con separatore nel nome impianto ricomposte", ricomposte)

    if bad_lines_count:
        totale_righe = len(df) + bad_lines_count
        pct_scartate = (bad_lines_count / totale_righe * 100) if totale_righe else 0
        log.warning(
            "  -> %d righe valide, %d righe scartate (malformate, %.2f%%), %d colonne",
            len(df), bad_lines_count, pct_scartate, len(df.columns),
        )
        if pct_scartate > _BAD_LINES_MAX_PCT:
            raise DataValidationError(
                f"Parser CSV MIMIT: {pct_scartate:.1f}% righe scartate "
                f"(soglia {_BAD_LINES_MAX_PCT}%). Corruzione strutturale probabile."
            )
    else:
        log.info("  -> %d righe, %d colonne (nessuna riga scartata)", len(df), len(df.columns))
    return df

# ──────────────────────────────────────────────────────────────────────────────
# API PUBBLICA
# ──────────────────────────────────────────────────────────────────────────────

def scarica_csv_mimit(url: str, fallback_url: str | None = None) -> pd.DataFrame:
    """Scarica un CSV MIMIT (con cache e fallback) e lo parsa in DataFrame."""
    return _parse_csv_mimit(_testo_da_cache_o_rete(url, fallback_url))


def scarica_dati() -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Download parallelo con ThreadPoolExecutor(2).
    Le eccezioni nei thread vengono ri-lanciate nel thread principale via .result().
    Restituisce (df_prezzi, df_impianti).
    """
    log.info("Download parallelo CSV MIMIT (prezzi + anagrafica)...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        fut_p = ex.submit(scarica_csv_mimit, URL_PREZZI,     URL_PREZZI_FALLBACK)
        fut_a = ex.submit(scarica_csv_mimit, URL_ANAGRAFICA, URL_ANAGRAFICA_FALLBACK)
    errors: dict[str, Exception] = {}
    try:
        df_prezzi = fut_p.result()
    except Exception as e:
        errors["prezzi"] = e
    try:
        df_impianti = fut_a.result()
    except Exception as e:
        errors["anagrafica"] = e
    if errors:
        parti = [f"{k}: {v}" for k, v in errors.items()]
        if all(isinstance(err, DataValidationError) for err in errors.values()):
            raise DataValidationError("Validazione CSV fallita — " + "; ".join(parti))
        raise DownloadError("Download fallito — " + "; ".join(parti))
    log.info("Download completato.")
    return df_prezzi, df_impianti
