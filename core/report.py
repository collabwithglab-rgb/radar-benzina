"""
core/report.py — Generazione dati report Radar Benzina.

Contiene:
- Statistica robusta (mediana, trimmed mean per IQR elevato)
- Estrazione dati per zona (con fallback configurabili)
- OSM spot-check con cache persistente e mirror fallback
- Calcolo punteggio affidabilità per-stazione (fase 2)
- genera_report_data(): assembla il dizionario completo per il template
"""

import hashlib
import json
import logging
import math
import time
import urllib.parse
import urllib.request
from urllib.error import HTTPError

import pandas as pd

from core.config import (
    VERSIONE, TIMEZONE,
    OSM_RAGGIO_M, OSM_RATE_LIMIT,
    OSM_CACHE_FILE, OSM_CACHE_TTL_DAYS, OSM_OVERPASS_URLS,
    OSM_TIMEOUT_SEC,
    STORICO_STAZIONI_FILE, STORICO_STAZIONI_GIORNI,
    get_config,
)
from core.utils import normalizza_comune, fsync_rename

log = logging.getLogger("radar_benzina")

# Giorni della settimana in italiano (per l'orario nel report)
_GIORNI_IT = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"]

# ── Soglie affidabilità ──
# La stazione deve apparire almeno il 25% dei giorni disponibili nello storico
# (es. con 90 giorni pieni = almeno 23 apparizioni; con 20 giorni raccolti = almeno 5)
AFFIDABILITA_MIN_APPARIZIONI_PCT = 0.25
# Floor assoluto: almeno 5 apparizioni indipendentemente dalla percentuale
# (evita promozioni con troppo poche osservazioni nei primi giorni di storico)
AFFIDABILITA_MIN_APPARIZIONI_ABS = 5
# La stazione deve avere meno del 10% di flag INCERTO nelle sue apparizioni
AFFIDABILITA_MAX_INCERTO_PCT     = 0.10
# Servono almeno 14 giorni di storico prima di attivare il badge
AFFIDABILITA_MIN_GIORNI_STORICO  = 14

# ──────────────────────────────────────────────────────────────────────────────
# STATISTICA ROBUSTA
# ──────────────────────────────────────────────────────────────────────────────

def _statistica_robusta(serie: pd.Series, label: str) -> float:
    """
    Calcola la mediana della serie — metrica unica e coerente.

    La mediana è usata SEMPRE (non più mix mediana/trimmed-mean) perché:
    - zero sensibilità agli outlier (il flag INCERTO li gestisce a parte)
    - nessun parametro di tuning (il trimmed mean dipendeva da soglia IQR)
    - coerenza temporale: il grafico storico non salta tra due metriche
    """
    if serie.empty:
        return float("nan")
    if len(serie) == 1:
        log.warning(
            "%s — serie con un singolo valore: %.3f €/L (statistica non affidabile).",
            label, serie.iloc[0],
        )
        return serie.iloc[0]
    mediana    = serie.median()
    q25, q75   = serie.quantile(0.25), serie.quantile(0.75)
    iqr        = q75 - q25
    log.info(
        "%s — mediana: %.3f €/L | IQR: %.3f | n=%d (range %.2f–%.2f)",
        label, mediana, iqr, len(serie), serie.min(), serie.max(),
    )
    if iqr > 0.30:
        log.warning(
            "%s — IQR elevato (%.3f > 0.30): la mediana resta robusta, nessun cambio metrica.",
            label, iqr,
        )
    return mediana

# ──────────────────────────────────────────────────────────────────────────────
# ESTRAZIONE DATI PER ZONA
# ──────────────────────────────────────────────────────────────────────────────

def _estrai_dati_zona(
    zona_norm: str,
    df_sicilia: pd.DataFrame,
    df_originale: pd.DataFrame,
) -> pd.DataFrame:
    """
    Estrae le stazioni di una zona dal DataFrame.
    Usa regole_fallback da config per comuni con nomi problematici
    (radice, ignora_spazi, alias).
    """
    cfg = get_config()
    if zona_norm in cfg.regole_fallback:
        regola = cfg.regole_fallback[zona_norm]
        metodo = regola.get("metodo")
        chiave = regola.get("chiave")
        log.info("Applicazione fallback configurato ('%s') per la zona: '%s'", metodo, zona_norm)
        if metodo == "radice":
            raw = df_originale[
                df_originale["comune_norm"].str.contains(chiave, case=False, na=False, regex=False)
            ]
        elif metodo == "ignora_spazi":
            c_norm = (
                df_originale["comune_norm"].astype(str)
                .str.replace(" ", "", regex=False).str.replace("-", "", regex=False)
            )
            i_norm = (
                df_originale["indirizzo"].astype(str)
                .str.replace(" ", "", regex=False).str.replace("-", "", regex=False)
            )
            col_nome = next(
                (c for c in ["nome_impianto", "nomeimpianto", "denominazione"]
                 if c in df_originale.columns),
                None,
            )
            mask = (
                c_norm.str.contains(chiave, case=False, na=False)
                | i_norm.str.contains(chiave, case=False, na=False)
            )
            if col_nome:
                n_norm = (
                    df_originale[col_nome].astype(str)
                    .str.replace(" ", "", regex=False).str.replace("-", "", regex=False)
                )
                mask = mask | n_norm.str.contains(chiave, case=False, na=False)
            raw = df_originale[mask]
        elif metodo == "alias":
            raw = df_originale[df_originale["comune_norm"] == chiave]
        else:
            log.warning("Metodo di fallback '%s' sconosciuto per '%s'", metodo, zona_norm)
            raw = df_originale.iloc[0:0]
        filtrati = raw[raw["provincia"].astype(str).str.strip().str.upper().isin(cfg.province_sicilia)]
        return filtrati.copy()
    return df_sicilia[df_sicilia["comune_norm"] == zona_norm].copy()

# ──────────────────────────────────────────────────────────────────────────────
# OSM SPOT-CHECK CON CACHE PERSISTENTE
# ──────────────────────────────────────────────────────────────────────────────

def _osm_cache_key(lat: float | str, lon: float | str) -> str:
    """Genera chiave cache univoca per coordinate + raggio."""
    return f"{float(lat):.4f},{float(lon):.4f},{OSM_RAGGIO_M}"


def _osm_cache_load() -> dict:
    """
    Carica e filtra la cache OSM rimuovendo voci scadute.
    Formato: { "lat,lon,raggio": {"osm_ok": bool, "ts": float} }
    """
    if not OSM_CACHE_FILE.exists():
        return {}
    try:
        data   = json.loads(OSM_CACHE_FILE.read_text(encoding="utf-8"))
        cutoff = time.time() - OSM_CACHE_TTL_DAYS * 86400
        return {k: v for k, v in data.items() if v.get("ts", 0) >= cutoff}
    except Exception as e:
        log.warning("OSM cache: errore lettura — ripartenza da zero: %s", e)
        return {}


def _osm_cache_save(cache: dict) -> None:
    """Scrittura atomica della cache OSM."""
    try:
        tmp = OSM_CACHE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(cache, indent=2), encoding="utf-8")
        fsync_rename(tmp, OSM_CACHE_FILE)
    except Exception as e:
        log.warning("OSM cache: errore scrittura (le verifiche non saranno cachate): %s", e)


def _osm_aggiungi_flag(records: list[dict], etichetta: str = "") -> list[dict]:
    """
    Aggiunge osm_ok (True/False/None) a ogni record.
    Approccio flag invece di esclusione: il report non è mai vuoto.
      True  → confermata da OSM entro OSM_RAGGIO_M
      False → non trovata (possibile gap OSM, non necessariamente inesistente)
      None  → coordinate mancanti o errore rete (fail-safe)

    v6.8:   query usa "nwr" (node+way+relation) — fix falsi negativi.
    v6.8.1: mirror fallback; HTTP 429 con backoff 15s; accesso difensivo tags["total"].
    """
    if not records:
        return records
    primo   = records[0]
    col_lat = next((k for k in ["latitudine", "lat"] if k in primo), None)
    col_lon = next((k for k in ["longitudine", "lon"] if k in primo), None)
    if not (col_lat and col_lon):
        log.warning("OSM spot-check (%s): coordinate assenti — flag=None.", etichetta)
        for r in records:
            r["osm_ok"] = None
        return records

    cache = _osm_cache_load()
    risultati: list[dict] = []

    for i, r in enumerate(records):
        r   = r.copy()
        lat = r.get(col_lat)
        lon = r.get(col_lon)

        if lat is None or lon is None or str(lat).strip() == "" or str(lon).strip() == "":
            log.warning(
                "OSM spot-check: coordinate mancanti per impianto %s — mantenuto (None).",
                r.get("idimpianto"),
            )
            r["osm_ok"] = None
            risultati.append(r)
            continue

        try:
            lat_f = float(lat)
            lon_f = float(lon)
            if not (math.isfinite(lat_f) and math.isfinite(lon_f)):
                raise ValueError("non-finite")
        except (TypeError, ValueError):
            log.warning(
                "OSM spot-check: coordinate non valide (%r, %r) per impianto %s — mantenuto (None).",
                lat, lon, r.get("idimpianto"),
            )
            r["osm_ok"] = None
            risultati.append(r)
            continue

        key           = _osm_cache_key(lat_f, lon_f)
        was_cache_hit = key in cache

        if was_cache_hit:
            r["osm_ok"] = cache[key]["osm_ok"]
            log.debug(
                "OSM cache HIT: impianto %s → osm_ok=%s",
                r.get("idimpianto"), r["osm_ok"],
            )
        else:
            query = (
                f"[out:json][timeout:10];"
                f'nwr["amenity"="fuel"](around:{OSM_RAGGIO_M},{lat},{lon});'
                f"out count;"
            )

            osm_ok_val: bool | None = None

            for overpass_url in OSM_OVERPASS_URLS:
                url = overpass_url + "?data=" + urllib.parse.quote(query)
                req = urllib.request.Request(
                    url, headers={"User-Agent": f"RadarBenzina/{VERSIONE}"}
                )
                try:
                    with urllib.request.urlopen(req, timeout=OSM_TIMEOUT_SEC) as resp:
                        data_osm = json.loads(resp.read())

                    elementi = data_osm.get("elements", [])

                    if not elementi:
                        log.warning(
                            "OSM risposta inattesa per impianto %s su %s "
                            "(elementi vuoti) — provo mirror successivo.",
                            r.get("idimpianto"), overpass_url,
                        )
                        continue

                    tags = elementi[0].get("tags")
                    if tags and "total" in tags:
                        osm_ok_val = int(tags["total"]) > 0
                    else:
                        log.warning(
                            "OSM: campo 'total' assente nella risposta per impianto %s "
                            "su %s — trattato come non verificabile (fail-safe None).",
                            r.get("idimpianto"), overpass_url,
                        )
                        osm_ok_val = None

                    break

                except HTTPError as e:
                    if e.code == 429:
                        log.warning(
                            "Overpass rate limit (429) su %s per impianto %s — "
                            "attesa 15s prima di provare il mirror successivo.",
                            overpass_url, r.get("idimpianto"),
                        )
                        time.sleep(15)
                    else:
                        log.warning(
                            "OSM HTTP %d su %s per impianto %s — provo mirror successivo.",
                            e.code, overpass_url, r.get("idimpianto"),
                        )
                    continue

                except Exception as e:
                    log.warning(
                        "OSM mirror %s fallito per impianto %s: %s — provo mirror successivo.",
                        overpass_url, r.get("idimpianto"), e,
                    )
                    continue

            else:
                log.warning(
                    "Tutti i mirror Overpass irraggiungibili per impianto %s — None.",
                    r.get("idimpianto"),
                )

            r["osm_ok"] = osm_ok_val
            if osm_ok_val is not None:
                cache[key] = {"osm_ok": osm_ok_val, "ts": time.time()}

            if i < len(records) - 1:
                time.sleep(OSM_RATE_LIMIT)

        risultati.append(r)

    _osm_cache_save(cache)
    confermati = sum(1 for r in risultati if r["osm_ok"] is True)
    non_conf   = sum(1 for r in risultati if r["osm_ok"] is False)
    non_verif  = sum(1 for r in risultati if r["osm_ok"] is None)
    log.info(
        "OSM spot-check (%s): %d confermati | %d non confermati | %d non verificabili (su %d).",
        etichetta, confermati, non_conf, non_verif, len(risultati),
    )
    return risultati

# ──────────────────────────────────────────────────────────────────────────────
# CALCOLO AFFIDABILITÀ PER-STAZIONE (Fase 2)
# ──────────────────────────────────────────────────────────────────────────────

def _carica_punteggi_affidabilita() -> dict[str, bool]:
    """
    Legge storico_stazioni.json e calcola quali stazioni sono "affidabili".

    Criteri:
    - Lo storico deve avere almeno AFFIDABILITA_MIN_GIORNI_STORICO giorni (14)
    - La stazione deve apparire almeno il 25% dei giorni disponibili
    - La stazione deve avere meno del 10% di flag INCERTO

    Restituisce un dict {"idimpianto_B": True, "idimpianto_G": True, ...}
    con solo le stazioni che superano la soglia.
    Se non ci sono abbastanza dati, restituisce {} (nessun badge attivo).
    """
    if not STORICO_STAZIONI_FILE.exists():
        log.info("Affidabilità: storico_stazioni.json non trovato — badge disattivato.")
        return {}

    try:
        raw = STORICO_STAZIONI_FILE.read_text(encoding="utf-8")
        storico = json.loads(raw) if raw.strip() else {}
    except Exception as e:
        log.warning("Affidabilità: errore lettura storico_stazioni.json (%s) — badge disattivato.", e)
        return {}

    giorni_totali = len(storico)
    if giorni_totali < AFFIDABILITA_MIN_GIORNI_STORICO:
        log.info(
            "Affidabilità: storico insufficiente (%d giorni, minimo %d) — badge disattivato.",
            giorni_totali, AFFIDABILITA_MIN_GIORNI_STORICO,
        )
        return {}

    # Conta apparizioni e flag incerto per ogni stazione
    apparizioni: dict[str, int] = {}
    incerto_count: dict[str, int] = {}

    for data, stazioni in storico.items():
        if not isinstance(stazioni, dict):
            continue
        for chiave, info in stazioni.items():
            if not isinstance(info, dict):
                continue
            apparizioni[chiave] = apparizioni.get(chiave, 0) + 1
            if info.get("i", False):
                incerto_count[chiave] = incerto_count.get(chiave, 0) + 1

    # Calcola soglia minima apparizioni (percentuale con floor assoluto)
    min_apparizioni = max(
        AFFIDABILITA_MIN_APPARIZIONI_ABS,
        int(giorni_totali * AFFIDABILITA_MIN_APPARIZIONI_PCT),
    )

    affidabili: dict[str, bool] = {}
    n_promossi = 0

    for chiave, n_app in apparizioni.items():
        if n_app < min_apparizioni:
            continue
        n_incerto = incerto_count.get(chiave, 0)
        pct_incerto = n_incerto / n_app if n_app > 0 else 1.0
        if pct_incerto <= AFFIDABILITA_MAX_INCERTO_PCT:
            affidabili[chiave] = True
            n_promossi += 1

    log.info(
        "Affidabilità: %d stazioni affidabili su %d tracciate "
        "(storico %d giorni, soglia %d app, max incerto %.0f%%).",
        n_promossi, len(apparizioni), giorni_totali,
        min_apparizioni, AFFIDABILITA_MAX_INCERTO_PCT * 100,
    )
    return affidabili


def _applica_affidabilita(records: list[dict], affidabili: dict[str, bool], carburante: str) -> list[dict]:
    """
    Aggiunge il flag 'affidabile' a ogni record in base allo storico.
    carburante: "B" o "G" — usato per costruire la chiave di lookup.
    """
    for r in records:
        id_imp = str(r.get("idimpianto", "")).strip()
        chiave = f"{id_imp}_{carburante}"
        r["affidabile"] = chiave in affidabili
    return records


def _normalizza_freschezza(records: list[dict]) -> None:
    """
    Normalizza il campo 'giorni_fa' dei record a int puro o None.
    La colonna è già calcolata in processor.py (step 8c) come sorgente
    unica di verità. Qui convertiamo solo NaN/NA pandas in None,
    così il template Jinja2 e il frontend JSON vedono sempre tipi puliti.
    """
    for r in records:
        g = r.get("giorni_fa")
        if g is None or pd.isna(g):
            r["giorni_fa"] = None
        else:
            try:
                r["giorni_fa"] = int(g)
            except (TypeError, ValueError):
                r["giorni_fa"] = None

# ──────────────────────────────────────────────────────────────────────────────
# RUN HASH
# ──────────────────────────────────────────────────────────────────────────────

def _calcola_run_hash(
    media_b: float,
    media_d: float,
    top3_b: list[dict],
    top3_d: list[dict],
    zone: list[dict],
    media_naz_b: float | None = None,
    media_naz_d: float | None = None,
    n_stazioni_b: int | None = None,
    n_stazioni_d: int | None = None,
) -> str:
    """
    Fingerprint deterministico di una run — SHA256 troncato a 16 char.

    Copre i valori "pubblicati" che devono coincidere tra i file generati:
    medie Sicilia, medie nazionali, n_stazioni e gli idimpianto delle top3
    (globali + per zona). Lo stesso hash iniettato in data.json e
    sicilia_completa.json dimostra che i due file derivano dalla stessa
    esecuzione di processa_dati().

    T06/B4 (v6.16.0): payload esteso con media_naz_b/d e n_stazioni_b/d per
    catturare anche eventuali divergenze su questi campi pubblicati.
    Frontend (public/js/app.js, public/js/render-classifica.js) consuma il
    valore come stringa opaca: cambia il payload, non il contratto.
    """
    def _ids(records: list[dict]) -> list[str]:
        return [str(r.get("idimpianto", "")) for r in records]

    def _fmt(v) -> str | None:
        if v is None or (isinstance(v, float) and pd.isna(v)):
            return None
        return f"{float(v):.4f}"

    def _fmt_int(v) -> int | None:
        if v is None:
            return None
        try:
            if isinstance(v, float) and pd.isna(v):
                return None
            return int(v)
        except (TypeError, ValueError):
            return None

    payload = {
        "mb":  _fmt(media_b),
        "md":  _fmt(media_d),
        "mnb": _fmt(media_naz_b),
        "mnd": _fmt(media_naz_d),
        "ns":  [_fmt_int(n_stazioni_b), _fmt_int(n_stazioni_d)],
        "tb":  _ids(top3_b),
        "td":  _ids(top3_d),
        "zn":  [
            [z["nome"], _ids(z.get("benzina", [])), _ids(z.get("gasolio", []))]
            for z in zone
        ],
    }
    blob = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:16]


# ──────────────────────────────────────────────────────────────────────────────
# API PUBBLICA
# ──────────────────────────────────────────────────────────────────────────────

def genera_report_data(
    df: pd.DataFrame,
    col_self: str | None,
    medie_nazionali: dict[str, float] | None = None,
) -> dict:
    """
    Assembla il dizionario report per il template Jinja2.
    v6.9.3: medie nazionali reali (pre-filtro Sicilia) + medie Sicilia separate.
    """
    cfg = get_config()

    now    = pd.Timestamp.now(tz=TIMEZONE)
    giorno = _GIORNI_IT[now.weekday()]
    orario = f"{giorno} {now.strftime('%d/%m/%Y')}"

    df_sicilia = df[df["provincia"].astype(str).str.strip().str.upper().isin(cfg.province_sicilia)]

    mask_b = df_sicilia["desccarburante"].str.contains("Benzina", case=False, na=False)
    mask_d = df_sicilia["desccarburante"].str.contains("Gasolio", case=False, na=False)

    # Medie Sicilia escludono stazioni INCERTO
    mask_puliti = ~df_sicilia["incerto"]
    serie_b = df_sicilia.loc[mask_b & mask_puliti, "prezzo"]
    serie_d = df_sicilia.loc[mask_d & mask_puliti, "prezzo"]
    media_b = _statistica_robusta(serie_b, "Benzina")
    media_d = _statistica_robusta(serie_d, "Gasolio")
    n_stazioni_b = len(serie_b)
    n_stazioni_d = len(serie_d)

    # M5/T18: range monitor — avvisa se p99 si avvicina al limite superiore config
    for _label, _serie, _carb in [("Benzina", serie_b, "benzina"), ("Gasolio", serie_d, "gasolio")]:
        if not _serie.empty:
            _, _vmax = cfg.range_prezzi.get(_carb, (0, 9999))
            _p99 = _serie.quantile(0.99)
            if _p99 > _vmax - 0.10:
                log.warning(
                    "Range monitor %s: p99=%.3f è vicino al limite range config %.2f "
                    "(delta=%.3f). Valutare aggiornamento range_prezzi in config.json.",
                    _label, _p99, _vmax, _vmax - _p99,
                )

    def _top_n(frame: pd.DataFrame, n: int = 3) -> list[dict]:
        # Tie-breaker deterministico: a parità di prezzo, idimpianto crescente.
        return (
            frame.sort_values(["prezzo", "idimpianto"], kind="stable")
            .head(n).to_dict("records")
        )

    # Top3 Sicilia escludono stazioni INCERTO
    df_sicilia_pulita = df_sicilia[~df_sicilia["incerto"]]
    # B6/T03: n=3 (rimosso buffer OSM_BUFFER_N=6 inutilizzato — _seleziona_top3_osm usa [:3])
    top_b_raw = _top_n(df_sicilia_pulita[mask_b.reindex(df_sicilia_pulita.index, fill_value=False)], n=3)
    top_d_raw = _top_n(df_sicilia_pulita[mask_d.reindex(df_sicilia_pulita.index, fill_value=False)], n=3)

    def _seleziona_top3_osm(records: list[dict], etichetta: str) -> list[dict]:
        """
        OSM spot-check sulle top stazioni: aggiunge il flag osm_ok come
        badge informativo, ma l'ordine è SEMPRE per prezzo crescente.
        Le Top3 rappresentano le 3 stazioni realmente più economiche.
        """
        log.info("OSM spot-check sulle top stazioni %s...", etichetta)
        checked = _osm_aggiungi_flag(records, etichetta)
        risultato = checked[:3]
        n_non_conf = sum(1 for r in risultato if r.get("osm_ok") is False)
        if n_non_conf:
            log.info(
                "%s: %d/%d stazioni top3 non confermate su OSM (badge informativo).",
                etichetta, n_non_conf, len(risultato),
            )
        return risultato

    top3_b = _seleziona_top3_osm(top_b_raw, "benzina_top")
    top3_d = _seleziona_top3_osm(top_d_raw, "gasolio_top")

    # Normalizza giorni_fa (int/None) sui record già arricchiti dal df.
    _normalizza_freschezza(top3_b)
    _normalizza_freschezza(top3_d)

    # Zone locali: mantengono stazioni INCERTO (badge rosso nel template)
    osm_cache_passiva = _osm_cache_load()

    def _enrich_osm_passive(records: list[dict]) -> None:
        for r in records:
            lat = r.get("latitudine", r.get("lat"))
            lon = r.get("longitudine", r.get("lon"))
            try:
                lat_f = float(lat)
                lon_f = float(lon)
                if math.isfinite(lat_f) and math.isfinite(lon_f):
                    cached = osm_cache_passiva.get(_osm_cache_key(lat_f, lon_f))
                    r["osm_ok"] = cached.get("osm_ok") if isinstance(cached, dict) else None
                else:
                    r["osm_ok"] = None
            except (TypeError, ValueError):
                r["osm_ok"] = None

    zone = []
    for zona in cfg.zone_interesse:
        zona_norm = normalizza_comune(zona)
        dati      = _estrai_dati_zona(zona_norm, df_sicilia, df)
        if dati.empty:
            log.warning("Nessuna stazione self trovata per la zona: %s.", zona)
            continue

        def _top3_tipo(tipo: str, _dati: pd.DataFrame = dati) -> list[dict]:
            return (
                _dati[_dati["desccarburante"].str.contains(tipo, case=False, na=False)]
                .sort_values(["prezzo", "idimpianto"], kind="stable")
                .head(3).to_dict("records")
            )

        recs_b = _top3_tipo("Benzina")
        recs_g = _top3_tipo("Gasolio")
        _normalizza_freschezza(recs_b)
        _normalizza_freschezza(recs_g)

        # OSM spot-check solo sulla stazione #1 (prezzo più basso) per tipo; #2-#3 da cache passiva
        if recs_b:
            checked = _osm_aggiungi_flag([recs_b[0]], f"zona_{zona_norm}_b")
            recs_b[0] = checked[0]
            _enrich_osm_passive(recs_b[1:])
        if recs_g:
            checked = _osm_aggiungi_flag([recs_g[0]], f"zona_{zona_norm}_g")
            recs_g[0] = checked[0]
            _enrich_osm_passive(recs_g[1:])

        zone.append({
            "nome":    zona,
            "benzina": recs_b,
            "gasolio": recs_g,
        })

    # Badge affidabilità: calcola punteggi e applica flag a tutti i record
    affidabili = _carica_punteggi_affidabilita()
    _applica_affidabilita(top3_b, affidabili, "B")
    _applica_affidabilita(top3_d, affidabili, "G")
    for z in zone:
        _applica_affidabilita(z["benzina"], affidabili, "B")
        _applica_affidabilita(z["gasolio"], affidabili, "G")

    # Top3 affidabili Sicilia: pool n=20 → filtra affidabile → top 3 per prezzo.
    # Usato dal frontend solo quando il toggle "Solo affidabili" è attivo.
    _N_AFF = 20
    _mask_b = mask_b.reindex(df_sicilia_pulita.index, fill_value=False)
    _mask_d = mask_d.reindex(df_sicilia_pulita.index, fill_value=False)
    top_b_aff_pool = _top_n(df_sicilia_pulita[_mask_b], n=_N_AFF)
    top_d_aff_pool = _top_n(df_sicilia_pulita[_mask_d], n=_N_AFF)
    _applica_affidabilita(top_b_aff_pool, affidabili, "B")
    _applica_affidabilita(top_d_aff_pool, affidabili, "G")
    _normalizza_freschezza(top_b_aff_pool)
    _normalizza_freschezza(top_d_aff_pool)
    top3_b_aff = _osm_aggiungi_flag(
        [r for r in top_b_aff_pool if r.get("affidabile")][:3], "benzina_top_aff"
    )
    top3_d_aff = _osm_aggiungi_flag(
        [r for r in top_d_aff_pool if r.get("affidabile")][:3], "gasolio_top_aff"
    )

    # Freschezza dati MIMIT: verifica se il CSV è di oggi o di un giorno passato
    # Tolleranza weekend: il MIMIT non pubblica sab/dom, quindi un ritardo
    # fisiologico non deve generare allarme.
    #   Lunedì (0): tolleranza 3 giorni (dati di venerdì = OK)
    #   Martedì-Venerdì (1-4): tolleranza 1 giorno
    #   Sabato (5): tolleranza 1 giorno (dati di venerdì = OK)
    #   Domenica (6): tolleranza 2 giorni (dati di venerdì = OK)
    _TOLLERANZA_MIMIT = {0: 3, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 2}

    dati_mimit_giorni_fa = None
    mimit_stale = False
    data_ultimo_mimit = None
    if "dtcomu" in df.columns:
        max_dtcomu = df["dtcomu"].max()
        if pd.notna(max_dtcomu):
            dt_max = pd.Timestamp(max_dtcomu)
            if dt_max.tzinfo is not None:
                dt_max = dt_max.tz_localize(None)
            now_naive = now.tz_localize(None) if now.tzinfo is not None else now
            dati_mimit_giorni_fa = max((now_naive - dt_max).days, 0)
            data_ultimo_mimit = dt_max.strftime("%d/%m/%Y")
            tolleranza = _TOLLERANZA_MIMIT[now_naive.weekday()]
            mimit_stale = dati_mimit_giorni_fa > tolleranza
            if mimit_stale:
                log.warning(
                    "Dati MIMIT non aggiornati: ultimo aggiornamento %d giorno/i fa (%s), "
                    "tolleranza per %s = %d giorni.",
                    dati_mimit_giorni_fa, dt_max.date(),
                    now_naive.strftime("%A"), tolleranza,
                )
            elif dati_mimit_giorni_fa >= 1:
                log.info(
                    "Dati MIMIT di %d giorno/i fa (%s) — entro tolleranza weekend (%s, max %d gg).",
                    dati_mimit_giorni_fa, dt_max.date(),
                    now_naive.strftime("%A"), tolleranza,
                )

    # Medie nazionali (calcolate pre-filtro Sicilia in processor.py)
    _mn = medie_nazionali or {}
    media_naz_b = _mn.get("benzina", float("nan"))
    media_naz_d = _mn.get("gasolio", float("nan"))

    # Fingerprint run: stesso valore in data.json e sicilia_completa.json.
    # T06/B4: payload include media_naz + n_stazioni per coerenza completa.
    run_hash = _calcola_run_hash(
        media_b, media_d, top3_b, top3_d, zone,
        media_naz_b=media_naz_b, media_naz_d=media_naz_d,
        n_stazioni_b=n_stazioni_b, n_stazioni_d=n_stazioni_d,
    )
    log.info("Run hash: %s", run_hash)

    return {
        "orario":   orario,
        "media_b":  media_b,
        "media_d":  media_d,
        "n_stazioni_b": n_stazioni_b,
        "n_stazioni_d": n_stazioni_d,
        "media_naz_b": media_naz_b,
        "media_naz_d": media_naz_d,
        "top3_b":     top3_b,
        "top3_d":     top3_d,
        "top3_b_aff": top3_b_aff,
        "top3_d_aff": top3_d_aff,
        "zone":     zone,
        "col_self": col_self,
        "dati_mimit_giorni_fa": dati_mimit_giorni_fa,
        "data_ultimo_mimit": data_ultimo_mimit,
        "mimit_stale": mimit_stale,
        "affidabili": affidabili,
        "run_hash": run_hash,
    }
