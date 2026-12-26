"""
core/config.py — Configurazione centralizzata Radar Benzina.

Contiene:
- Eccezioni personalizzate (gerarchia RadarError)
- Costanti di sistema (URL, timeout, soglie, path)
- Config dataclass (zone, province, range prezzi, fallback)
- Tema visivo (_C, _FONT) condiviso con grafico.py e template
- carica_config() per leggere e validare config.json

Il singleton _CONFIG viene inizializzato da carica_config() e letto
dagli altri moduli tramite get_config().
"""

import json
import logging
import math
from dataclasses import dataclass, field
from pathlib import Path
from zoneinfo import ZoneInfo

from core.utils import normalizza_comune

# ──────────────────────────────────────────────────────────────────────────────
# ECCEZIONI
# ──────────────────────────────────────────────────────────────────────────────
class RadarError(Exception):
    """Eccezione base per tutti gli errori applicativi di Radar Benzina."""

class DownloadError(RadarError):
    """Errore durante il download dei CSV dal MIMIT (rete, timeout, HTTP)."""

class DataValidationError(RadarError):
    """Errore di validazione dati: dataset vuoto, colonne mancanti, anomalie massa."""

class ConfigError(RadarError):
    """Errore di configurazione: file mancante, JSON malformato, chiavi assenti."""

# ──────────────────────────────────────────────────────────────────────────────
# COSTANTI DI SISTEMA
# ──────────────────────────────────────────────────────────────────────────────

# Versione centralizzata: aggiornare qui propaga a log, JSON del sito e template.html
VERSIONE = "1.0.1"

# URL MIMIT. Il vecchio dominio MISE rimanda a una pagina http non cifrata:
# resta solo come riserva.
URL_PREZZI              = "https://www.mimit.gov.it/images/exportCSV/prezzo_alle_8.csv"
URL_PREZZI_FALLBACK     = "https://www.mise.gov.it/images/exportCSV/prezzo_alle_8.csv"
URL_ANAGRAFICA          = "https://www.mimit.gov.it/images/exportCSV/anagrafica_impianti_attivi.csv"
URL_ANAGRAFICA_FALLBACK = "https://www.mise.gov.it/images/exportCSV/anagrafica_impianti_attivi.csv"

# Rete e retry
RETRY_MAX_TENTATIVI  = 3
RETRY_DELAY_BASE     = 2
HTTP_TIMEOUT_SEC     = 15
OSM_TIMEOUT_SEC      = 12

# Cache locale CSV MIMIT
CACHE_DIR            = Path("cache_mimit")
CACHE_SCADENZA_ORE   = 4
CACHE_MIN_BYTES      = 50_000       # < 50 KB = file corrotto o pagina errore

# Soglie validazione dati
MAX_ANOMALIE_PERCENTUALE = 5.0
MIN_RIGHE_DATASET    = 5000
MIN_RIGHE_SICILIA    = 300
MIN_ANOMALIE_ASSOLUTE = 10

# File di lavoro
CONFIG_FILE          = Path("config.json")
STORICO_FILE         = Path("storico.csv")
STORICO_STAZIONI_FILE = Path("storico_stazioni.json")
STORICO_IQR_FILE     = Path("storico_iqr.json")
STORICO_IQR_GIORNI   = 7               # rolling window per stabilizzare IQR
INDEX_HTML_FILE      = Path("index.html")
SITE_DATA_FILE       = Path("public/data.json")
SITE_SICILIA_FILE    = Path("public/sicilia_completa.json")
SITE_STORICO_GIORNI  = 90             # rolling window storico nel data.json (3 mesi)
STORICO_MEDIE_GIORNI     = 30          # rolling window grafico trend
STORICO_STAZIONI_GIORNI  = 90          # rolling window badge affidabilità (3 mesi)
TIMEZONE             = ZoneInfo("Europe/Rome")

# Coordinate bounding box Sicilia (include Lampedusa, Pantelleria, Ustica, Egadi, Eolie)
STALE_DAYS           = 10
SICILIA_LAT          = (35.4, 38.9)
SICILIA_LON          = (11.9, 15.7)

# OpenStreetMap — verifica posizione stazioni
OSM_RAGGIO_M         = 200
OSM_RATE_LIMIT       = 5.0
OSM_BUFFER_N         = 6
OSM_CACHE_FILE       = Path("osm_cache.json")
OSM_CACHE_TTL_DAYS   = 7
OSM_OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]

# Soglie diagnostiche
INCOERENZA_B_D_SOGLIA = -0.10      # benzina/gasolio — LOG ONLY
OUTLIER_IQR_MULT_HI  = 3.0          # outlier per-provincia — limite superiore
OUTLIER_IQR_MULT_LO  = 4.0          # outlier per-provincia — limite inferiore (più tollerante)

# ──────────────────────────────────────────────────────────────────────────────
# CONFIG DATACLASS
# ──────────────────────────────────────────────────────────────────────────────
@dataclass
class Config:
    """Configurazione utente caricata da config.json."""
    province_sicilia: list[str] = field(default_factory=lambda: [
        "AG", "CL", "CT", "EN", "ME", "PA", "RG", "SR", "TP"
    ])
    zone_interesse:  list[str]  = field(default_factory=list)
    range_prezzi:    dict       = field(default_factory=lambda: {
        "benzina": (1.20, 2.40),
        "gasolio": (1.20, 2.40),
    })
    regole_fallback: dict = field(default_factory=dict)

# Singleton — inizializzato da carica_config(), letto da get_config()
_CONFIG = Config()

def get_config() -> Config:
    """Restituisce la configurazione corrente (read-only)."""
    return _CONFIG

# ──────────────────────────────────────────────────────────────────────────────
# TEMA VISIVO — condiviso con grafico.py e template.html
# ──────────────────────────────────────────────────────────────────────────────
FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif"
COLORI: dict[str, str] = {
    "bg":             "#f2f2f7",
    "card":           "#ffffff",
    "card_alt":       "#f5f5f7",
    "card_zona":      "#f0f0f5",
    "text":           "#1c1c1e",
    "text2":          "#3a3a3c",
    "text3":          "#6c6c70",
    "sep":            "#dcdce0",
    "sep2":           "#eaeaee",
    "green":          "#1a7d34",
    "diesel":         "#3a3a40",
    "blue":           "#007aff",
    "pill_green":     "#d4f0de",
    "pill_diesel":    "#e2e2e8",
    "badge_bg":       "#cce0ff",
    "badge_txt":      "#003d99",
    "badge_zona_bg":  "#dceeff",
    "badge_zona_txt": "#003080",
    "section_sub":    "#6c6c70",
}

# ──────────────────────────────────────────────────────────────────────────────
# CARICA CONFIGURAZIONE
# ──────────────────────────────────────────────────────────────────────────────
log = logging.getLogger("radar_benzina")

def carica_config(percorso: Path | None = None) -> Config:
    """
    Legge e valida config.json, aggiorna il singleton _CONFIG.
    Solleva ConfigError per file mancanti, JSON malformato, o valori non validi.
    """
    global _CONFIG
    target = percorso or CONFIG_FILE
    if not target.exists():
        raise ConfigError(
            f"File di configurazione non trovato: {target}\n"
            "Crea config.json partendo dall'esempio config.example.json."
        )
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ConfigError(f"config.json malformato: {exc}") from exc

    if not isinstance(raw, dict):
        raise ConfigError("config.json deve contenere un oggetto JSON.")

    chiavi_richieste = ["province_sicilia", "zone_interesse", "range_prezzi"]
    mancanti = [k for k in chiavi_richieste if k not in raw]
    if mancanti:
        raise ConfigError(f"Chiavi mancanti in config.json: {mancanti}")

    if not isinstance(raw["range_prezzi"], dict):
        raise ConfigError("range_prezzi in config.json deve essere un dizionario.")

    # Valida min < max e finiti per ogni range prezzi
    range_prezzi_validato: dict[str, tuple[float, float]] = {}
    for carb, limiti in raw["range_prezzi"].items():
        if not isinstance(limiti, (list, tuple)) or len(limiti) != 2:
            raise ConfigError(
                f"range_prezzi['{carb}'] non valido: {limiti} "
                "(atteso [min, max] con min < max)"
            )
        try:
            vmin, vmax = float(limiti[0]), float(limiti[1])
        except (TypeError, ValueError) as exc:
            raise ConfigError(
                f"range_prezzi['{carb}'] contiene valori non numerici: {limiti}"
            ) from exc
        if not (math.isfinite(vmin) and math.isfinite(vmax)) or vmin >= vmax:
            raise ConfigError(
                f"range_prezzi['{carb}'] non valido: {limiti} "
                "(atteso [min, max] finiti con min < max)"
            )
        range_prezzi_validato[carb] = (vmin, vmax)

    try:
        regole_raw = {
            normalizza_comune(nome): regola
            for nome, regola in raw.get("regole_fallback", {}).items()
        }
        _CONFIG = Config(
            province_sicilia = list(raw["province_sicilia"]),
            zone_interesse   = list(raw["zone_interesse"]),
            range_prezzi     = range_prezzi_validato,
            regole_fallback  = regole_raw,
        )
    except Exception as exc:
        raise ConfigError(f"Valori non validi in config.json: {exc}") from exc

    log.debug("Zone caricate da config.json (debug encoding):")
    for nome in _CONFIG.zone_interesse:
        norm = nome.encode("utf-8", "ignore").decode("utf-8")
        if norm != nome:
            log.warning(
                "  ZONA SPORCA: %r → %r (byte eliminati durante sanitizzazione UTF-8)",
                nome, norm,
            )
        else:
            log.debug("  %r  len=%d  bytes=%r", nome, len(nome), nome.encode("utf-8"))

    if _CONFIG.regole_fallback:
        log.info("Regole fallback caricate: %s", list(_CONFIG.regole_fallback.keys()))
    log.info(
        "Config caricata: %d province, %d zone, range benzina %s, range gasolio %s",
        len(_CONFIG.province_sicilia), len(_CONFIG.zone_interesse),
        _CONFIG.range_prezzi.get("benzina"), _CONFIG.range_prezzi.get("gasolio"),
    )
    return _CONFIG
