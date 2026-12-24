"""
core/observability.py — Layer di observability (Fase 4 — Settimana 1)

Scopo:
    Aggiungere un audit trail (run_meta.json + anomalies.log) SENZA alterare
    la logica esistente della pipeline. Ogni funzione è wrappata in try/except
    e non può in nessun caso far fallire il flusso principale.

Output (tutti in logs/, NON in public/):
    logs/run_meta.json       — snapshot dell'ultimo run (sovrascritto ogni volta)
    logs/anomalies.log       — JSONL append-only, una riga per evento

Uso tipico:
    from core import observability
    observability.init_run()                        # all'inizio del run
    observability.count("stazioni_totali", 890)     # contatori cumulativi
    observability.log_anomaly("iqr_outlier", ...)   # un evento
    observability.finalize(phase="success")         # alla fine del run

Nessuna funzione di questo modulo solleva eccezioni verso il chiamante.
Se la scrittura fallisce (disk full, permission denied, ecc.) viene emesso
un log.warning e il resto della pipeline prosegue normalmente.

Per rimuovere completamente questo layer basta:
    1. Eliminare questo file
    2. Rimuovere gli import/chiamate in main.py e core/processor.py
"""

import hashlib
import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from core.utils import fsync_rename

log = logging.getLogger("radar_benzina")

# ──────────────────────────────────────────────────────────────────────────────
# PATH — logs/ alla root del progetto, mai in public/
# I file sono versionati per data UTC (YYYY-MM-DD); la retention cancella
# automaticamente quelli più vecchi di _RETENTION_DAYS ad ogni init_run.
# ──────────────────────────────────────────────────────────────────────────────
LOGS_DIR = Path("logs")
_RUN_META_PREFIX = "run_meta_"
_RUN_META_SUFFIX = ".json"
_ANOMALIES_PREFIX = "anomalies_"
_ANOMALIES_SUFFIX = ".log"

# Retention: elimina automaticamente file in logs/ più vecchi di N giorni
_RETENTION_DAYS = 7

# Cap anti-runaway: se un singolo run supera questa soglia di eventi,
# smette silenziosamente di loggare (previene esplosione del file in caso
# di bug che produce anomalie a cascata). Il flag viene salvato in run_meta.
_ANOMALY_CAP_PER_RUN = 5000

# ──────────────────────────────────────────────────────────────────────────────
# STATO INTERNO — singleton di modulo, opaco al resto della codebase
# ──────────────────────────────────────────────────────────────────────────────
_tracker: "RunTracker | None" = None


class RunTracker:
    """
    Accumulatore di metadati per un singolo run.

    Tutti i metodi sono no-op se falliscono: niente di questo modulo
    può interrompere la pipeline.
    """

    def __init__(self) -> None:
        self.started_at = datetime.now(timezone.utc)
        self.run_id = self.started_at.strftime("%Y-%m-%dT%H:%M:%SZ")
        # File versionati per data UTC: congelati a init_run() — anche se
        # il run attraversa la mezzanotte, tutti gli scritti finiscono nello
        # stesso file coerente col run_id.
        run_date = self.started_at.strftime("%Y-%m-%d")
        self.run_meta_file = LOGS_DIR / f"{_RUN_META_PREFIX}{run_date}{_RUN_META_SUFFIX}"
        self.anomalies_log_file = LOGS_DIR / f"{_ANOMALIES_PREFIX}{run_date}{_ANOMALIES_SUFFIX}"
        self.counters: dict = {}
        self.flags: list = []
        self.anomaly_count = 0  # per cap anti-runaway
        self.anomaly_capped = False

    def count(self, key: str, value=1) -> None:
        try:
            self.counters[key] = self.counters.get(key, 0) + value
        except Exception:
            pass

    def set(self, key: str, value) -> None:
        try:
            self.counters[key] = value
        except Exception:
            pass

    def flag(self, label: str) -> None:
        try:
            if label not in self.flags:
                self.flags.append(label)
        except Exception:
            pass


# ──────────────────────────────────────────────────────────────────────────────
# API PUBBLICA — tutte le funzioni sono safe (non sollevano eccezioni)
# ──────────────────────────────────────────────────────────────────────────────

def init_run() -> None:
    """Inizializza un nuovo run. Chiamare una volta all'avvio della pipeline."""
    global _tracker
    try:
        _tracker = RunTracker()
        _ensure_logs_dir()
        _purge_old_logs()
    except Exception as e:
        log.warning("observability: init failed (non-fatal): %s", e)
        _tracker = None


def count(key: str, value=1) -> None:
    """Incrementa un contatore. No-op se il tracker non è inizializzato."""
    if _tracker is None:
        return
    _tracker.count(key, value)


def set_counter(key: str, value) -> None:
    """Imposta un contatore a un valore assoluto. No-op se non inizializzato."""
    if _tracker is None:
        return
    _tracker.set(key, value)


def flag(label: str) -> None:
    """Aggiunge un flag/warning al run corrente (idempotente)."""
    if _tracker is None:
        return
    _tracker.flag(label)


def log_anomaly(anomaly_type: str, **fields) -> None:
    """
    Scrive una entry JSONL in anomalies.log.

    Formato: una riga = un evento JSON autonomo.
    Ogni entry contiene timestamp UTC, run_id e tipo; i **fields extra sono
    serializzati as-is (non-serializable → convertiti via str()).

    Non solleva mai eccezioni; se fallisce, logga un warning e prosegue.
    """
    if _tracker is None:
        return
    if _tracker.anomaly_count >= _ANOMALY_CAP_PER_RUN:
        if not _tracker.anomaly_capped:
            _tracker.anomaly_capped = True
            _tracker.flag("anomaly_log_capped")
            log.warning(
                "observability: raggiunto cap di %d anomalie/run, "
                "eventi successivi non loggati.",
                _ANOMALY_CAP_PER_RUN,
            )
        return
    try:
        _ensure_logs_dir()
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "run_id": _tracker.run_id,
            "type": anomaly_type,
        }
        entry.update(fields)
        line = json.dumps(entry, ensure_ascii=False, default=str)
        with _tracker.anomalies_log_file.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
        _tracker.anomaly_count += 1
    except Exception as e:
        # Warning-only, il resto della pipeline non deve accorgersene
        log.warning("observability: log_anomaly failed (non-fatal): %s", e)


def finalize(phase: str = "success", error=None) -> None:
    """
    Scrive run_meta.json con tutti i contatori raccolti durante il run.

    phase: "success" | "failed" | "degraded" (futuro uso)
    error: oggetto Exception o stringa, opzionale

    Scrittura atomica via tmp + rename. Non solleva mai.
    """
    if _tracker is None:
        return
    try:
        completed_at = datetime.now(timezone.utc)
        duration_s = round(
            (completed_at - _tracker.started_at).total_seconds(), 2
        )
        try:
            config_hash = hashlib.sha256(
                Path("config.json").read_bytes()
            ).hexdigest()[:8]
        except Exception:
            config_hash = "unknown"

        meta = {
            "schema_version": 1,
            "run_id": _tracker.run_id,
            "version": _get_version(),
            "config_hash": config_hash,
            "started_at": _tracker.started_at.isoformat(),
            "completed_at": completed_at.isoformat(),
            "duration_s": duration_s,
            "phase": phase,
            "error": str(error) if error is not None else None,
            "counters": dict(_tracker.counters),
            "flags": list(_tracker.flags),
            "anomaly_events": _tracker.anomaly_count,
            "anomaly_capped": _tracker.anomaly_capped,
        }
        _ensure_logs_dir()
        _write_json_atomic(_tracker.run_meta_file, meta)
        log.info(
            "observability: %s scritto (phase=%s, events=%d, duration=%.1fs)",
            _tracker.run_meta_file.name, phase, _tracker.anomaly_count, duration_s,
        )
    except Exception as e:
        log.warning("observability: finalize failed (non-fatal): %s", e)


# ──────────────────────────────────────────────────────────────────────────────
# HELPERS PRIVATI
# ──────────────────────────────────────────────────────────────────────────────

def _ensure_logs_dir() -> None:
    """Crea logs/ se non esiste. Idempotente."""
    try:
        LOGS_DIR.mkdir(exist_ok=True)
    except Exception as e:
        log.warning("observability: impossibile creare %s: %s", LOGS_DIR, e)


def _purge_old_logs() -> None:
    """
    Elimina i file run_meta_*.json e anomalies_*.log in logs/ più vecchi di
    _RETENTION_DAYS giorni (basato su mtime).

    Chiamata da init_run(), totalmente safe: errori su singoli file sono
    silenziati, errori globali degradano a warning senza bloccare nulla.
    """
    try:
        if not LOGS_DIR.exists():
            return
        cutoff_ts = datetime.now(timezone.utc).timestamp() - _RETENTION_DAYS * 86400
        purged = 0
        for f in LOGS_DIR.iterdir():
            try:
                if not f.is_file():
                    continue
                name = f.name
                is_meta = name.startswith(_RUN_META_PREFIX) and name.endswith(_RUN_META_SUFFIX)
                is_anom = name.startswith(_ANOMALIES_PREFIX) and name.endswith(_ANOMALIES_SUFFIX)
                if not (is_meta or is_anom):
                    continue  # non gestito da observability, non toccare
                if f.stat().st_mtime < cutoff_ts:
                    f.unlink()
                    purged += 1
            except Exception:
                continue  # un singolo file fallito non ferma la purge
        if purged:
            log.info("observability: purge retention — eliminati %d file >%dgg",
                     purged, _RETENTION_DAYS)
    except Exception as e:
        log.warning("observability: purge_old_logs failed (non-fatal): %s", e)


def _write_json_atomic(path: Path, data: dict) -> None:
    """Scrittura atomica via file temporaneo + rename."""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(data, indent=2, ensure_ascii=False, default=str),
        encoding="utf-8",
    )
    fsync_rename(tmp, path)


def _get_version() -> str:
    """Legge la versione centrale da core.config senza creare cicli."""
    try:
        from core.config import VERSIONE
        return VERSIONE
    except Exception:
        return "unknown"
