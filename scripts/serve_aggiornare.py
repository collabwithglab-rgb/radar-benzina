"""Decide se il workflow deve rigenerare i dati oppure può saltare il giro.

Il workflow parte più volte nella mattinata, perché GitHub può ritardare gli
avvii programmati. Si salta solo se il sito mostra già i prezzi del file online.

Dopo mezzogiorno, se oggi il sito non si è ancora aggiornato, si esegue
comunque: è così che compare l'avviso quando il Ministero non pubblica.
Nel dubbio (rete, file illeggibile) si esegue: ci pensa main.py a gestire l'errore.

Solo libreria standard: gira prima dell'installazione dei pacchetti.
"""
from __future__ import annotations

import json
import os
import re
import urllib.request
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

RADICE = Path(__file__).resolve().parent.parent
# Copie di core/config.py, che richiede pandas. test_fixes.py verifica che coincidano.
TIMEZONE = ZoneInfo("Europe/Rome")
URL_PREZZI = "https://www.mimit.gov.it/images/exportCSV/prezzo_alle_8.csv"

ORA_LIMITE = 12


def data_file_online(url: str = URL_PREZZI) -> date | None:
    """Data scritta nella prima riga del CSV ("Estrazione del 2026-12-23")."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "RadarBenzina"})
        with urllib.request.urlopen(req, timeout=30) as risposta:
            riga = risposta.readline(200).decode("utf-8-sig", errors="replace")
        trovata = re.search(r"Estrazione del (\d{4}-\d{2}-\d{2})", riga)
        return date.fromisoformat(trovata[1]) if trovata else None
    except (OSError, ValueError) as e:
        print(f"File del Ministero non leggibile: {e}")
        return None


def stato_sito(percorso: Path = RADICE / "public" / "data.json") -> tuple[date | None, date | None]:
    """(data dei prezzi pubblicati, giorno dell'ultimo aggiornamento)."""
    try:
        dati = json.loads(percorso.read_text(encoding="utf-8"))
        prezzi = datetime.strptime(dati["mimit"]["data_ultimo"], "%d/%m/%Y").date()
        aggiornato = datetime.fromisoformat(dati["aggiornato"]).astimezone(TIMEZONE).date()
        return prezzi, aggiornato
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"data.json non leggibile: {e}")
        return None, None


def serve(online: date | None, prezzi: date | None, aggiornato: date | None, adesso: datetime) -> bool:
    if online is None or prezzi is None or aggiornato is None:
        return True
    if online > prezzi:
        return True
    return aggiornato < adesso.date() and adesso.hour >= ORA_LIMITE


def main() -> None:
    online = data_file_online()
    prezzi, aggiornato = stato_sito()
    esegui = serve(online, prezzi, aggiornato, datetime.now(TIMEZONE))
    print(f"File online: {online} | sul sito: {prezzi} (aggiornato il {aggiornato}) -> {'eseguo' if esegui else 'salto'}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(f"esegui={'true' if esegui else 'false'}\n")


if __name__ == "__main__":
    main()
