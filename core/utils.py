"""
core/utils.py — Funzioni utility pure, senza stato.
Usate da config, processor, report, sender.
"""

import math
import os
import unicodedata
from pathlib import Path

import pandas as pd


def normalizza_comune(testo: str) -> str:
    """
    Normalizza un nome di comune per confronto fuzzy:
    UTF-8 safe → UPPER → rimuovi accenti (NFKD) → rimuovi apostrofi.
    Es: "Paternò" → "PATERNO", "Sant'Agata" → "SANTAGATA"
    """
    testo_pulito  = str(testo).encode("utf-8", "ignore").decode("utf-8")
    testo_upper   = testo_pulito.upper()
    nfkd          = unicodedata.normalize("NFKD", testo_upper)
    senza_accenti = "".join(c for c in nfkd if unicodedata.category(c) != "Mn")
    return (
        senza_accenti.replace("'", "")
        .replace("`", "")
        .replace("\u2019", "")
        .replace("\u2018", "")
        .strip()
    )


def fmt_media(val: float) -> str:
    """Formatta un prezzo medio: 3 decimali o 'N/D' se mancante o non finito."""
    try:
        if val is None or pd.isna(val):
            return "N/D"
        f = float(val)
        return f"{f:.3f}" if math.isfinite(f) else "N/D"
    except (TypeError, ValueError):
        return "N/D"


def fsync_rename(tmp: Path, dest: Path) -> None:
    """
    Flush + fsync sul file temporaneo, poi rename atomico.
    Sicuro su filesystem GitHub Actions (ext4/overlay).
    Previene file corrotti se il processo viene killato mid-write.
    """
    with open(tmp, "a") as fh:
        fh.flush()
        os.fsync(fh.fileno())
    tmp.replace(dest)
