#!/usr/bin/env python3
"""
Radar Benzina — Orchestratore principale

Sistema automatico che scarica i prezzi carburanti dal MIMIT,
elabora i dati (focus Sicilia) e genera i file pubblicati dal sito
(report HTML e JSON). Gira su GitHub Actions una volta al giorno (avvii programmati dalle 9).

Flusso:
 1. Carica configurazione (config.json)
 2. Download parallelo CSV MIMIT (prezzi + anagrafica)
 3. Elaborazione: self → merge → INCERTO → dedup → staleness
                  → coordinate → sanity → outlier → diagnostica
 4. Guard dataset vuoto
 5. Report: medie (escluso INCERTO), top3 Sicilia, zone locali
 6. Storico CSV (UPSERT rolling window)
 7. Grafico trend
 8. Genera HTML (badge INCERTO/WINNER, effetti gold/red)
 9. Salva index.html per GitHub Pages (CID → base64)
10. Salva public/data.json (aggregati per il frontend)
11. Salva public/sicilia_completa.json (ricerca globale)

I file pubblicati (9-11) vengono scritti solo dopo la generazione completa
del report: se uno step precedente fallisce, il sito resta all'ultima
versione valida.

Architettura modulare:
  core/config.py      → eccezioni, costanti, Config, palette
  core/utils.py       → funzioni utility pure
  core/downloader.py  → download CSV con cache e retry
  core/processor.py   → pipeline elaborazione dati
  core/report.py      → statistiche, OSM, generazione report
  output/sender.py    → HTML, storico, JSON del sito, GitHub Pages
  grafico.py          → generazione grafico trend PNG
  main.py             → questo file (orchestratore)
"""

import logging
import math
import sys

from core.config import (
    VERSIONE, COLORI, TIMEZONE,
    RadarError, ConfigError, DownloadError, DataValidationError,
    carica_config,
)
import pandas as pd
from core.downloader import scarica_dati
from core.processor import processa_dati
from core.report import genera_report_data
from core import observability
from output.sender import (
    genera_html, aggiorna_storico, aggiorna_storico_stazioni,
    salva_index_html, salva_data_json, salva_sicilia_completa,
)
from grafico import crea_grafico_trend

# ──────────────────────────────────────────────────────────────────────────────
# LOGGING
# ──────────────────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
log = logging.getLogger("radar_benzina")

# ──────────────────────────────────────────────────────────────────────────────
# INSIGHT: RISPARMIO + TREND
# ──────────────────────────────────────────────────────────────────────────────

def _arricchisci_report(report: dict, df_storico) -> None:
    """Aggiunge dati derivati per i blocchi WOW/trend/gamification nel template."""
    import pandas as pd

    # ── Risparmio su 50€: media Sicilia vs miglior prezzo ──
    # Formula: 50 × (media - miglior) / media
    # = quanto risparmi in € se spendi 50€ al miglior prezzo anziché alla media
    risparmio_b = risparmio_d = None
    miglior_b = miglior_d = None

    media_b = report.get("media_b")
    media_d = report.get("media_d")

    if report["top3_b"] and media_b is not None and not math.isnan(media_b) and media_b > 0:
        miglior_b = report["top3_b"][0]["prezzo"]
        diff = media_b - miglior_b
        if diff > 0.005:
            risparmio_b = 50 * diff / media_b

    if report["top3_d"] and media_d is not None and not math.isnan(media_d) and media_d > 0:
        miglior_d = report["top3_d"][0]["prezzo"]
        diff = media_d - miglior_d
        if diff > 0.005:
            risparmio_d = 50 * diff / media_d

    report["risparmio_b"] = risparmio_b
    report["risparmio_d"] = risparmio_d
    report["miglior_b"] = miglior_b
    report["miglior_d"] = miglior_d
    # Diff grezza €/L per badge gamification
    report["diff_b"] = (media_b - miglior_b) if (miglior_b is not None and media_b is not None and not math.isnan(media_b)) else None
    report["diff_d"] = (media_d - miglior_d) if (miglior_d is not None and media_d is not None and not math.isnan(media_d)) else None

    # ── Trend 7gg: variazione % benzina + gasolio (media mobile 3gg vs 3gg) ──
    # Con ≥6 punti: media ultimi 3 giorni vs media 3 giorni precedenti.
    # Con 2-5 punti: fallback a confronto puntuale ultimo vs penultimo.
    # Più stabile del vecchio confronto puntuale oggi-vs-7gg-fa.
    trend_txt = None
    trend_icon = None
    trend_b_txt = trend_d_txt = None
    trend_b_pct = trend_d_pct = None

    df_trend = df_storico
    if df_trend is not None and "data" in df_trend.columns:
        df_tmp = df_trend.copy()
        df_tmp["data"] = pd.to_datetime(df_tmp["data"], errors="coerce")
        cutoff_trend = pd.Timestamp.now(tz=TIMEZONE).tz_localize(None) - pd.Timedelta(days=14)
        df_trend = df_tmp[df_tmp["data"].notna() & (df_tmp["data"] >= cutoff_trend)]

    if df_trend is not None and len(df_trend) >= 2:
        parti = []
        pct_values = {}

        for carb, label in [("benzina", "Benzina"), ("gasolio", "Gasolio")]:
            vals = pd.to_numeric(df_trend[carb], errors="coerce").dropna()
            pct = None
            if len(vals) >= 6:
                media_recente = float(vals.iloc[-3:].mean())
                media_prec    = float(vals.iloc[-6:-3].mean())
                if media_prec > 0:
                    pct = (media_recente - media_prec) / media_prec * 100
            elif len(vals) >= 2:
                v_oggi, v_ref = float(vals.iloc[-1]), float(vals.iloc[-2])
                if v_ref > 0:
                    pct = (v_oggi - v_ref) / v_ref * 100

            if pct is not None and abs(pct) > 0.3:
                parti.append(f"{label} {pct:+.1f}%")
                pct_values[carb] = pct
            else:
                parti.append(f"{label} stabile")
                pct_values[carb] = 0.0

            if carb == "benzina":
                trend_b_pct = pct_values[carb]
                trend_b_txt = f"{pct_values[carb]:+.1f}%" if abs(pct_values[carb]) > 0.3 else "stabile"
            else:
                trend_d_pct = pct_values[carb]
                trend_d_txt = f"{pct_values[carb]:+.1f}%" if abs(pct_values[carb]) > 0.3 else "stabile"

        if parti:
            trend_txt = " \u00B7 ".join(parti)
            b_down = pct_values.get("benzina", 0) < -0.3
            b_up   = pct_values.get("benzina", 0) > 0.3
            d_down = pct_values.get("gasolio", 0) < -0.3
            d_up   = pct_values.get("gasolio", 0) > 0.3
            if b_down and d_down:
                trend_icon = "\U0001F389"      # 🎉 entrambi in calo
            elif b_up and d_up:
                trend_icon = "\U0001F6A8"      # 🚨 entrambi in salita
            elif b_down or d_down:
                trend_icon = "\U0001F4C9"      # 📉 almeno uno in calo
            elif b_up or d_up:
                trend_icon = "\U0001F4C8"      # 📈 almeno uno in salita
            else:
                trend_icon = "\u2696\uFE0F"    # ⚖️ entrambi stabili

    # Emoji per-carburante (📈 su, 📉 giù, vuoto se stabile)
    trend_b_emoji = ""
    trend_d_emoji = ""
    if trend_b_pct is not None:
        if trend_b_pct > 0.3:
            trend_b_emoji = "\U0001F4C8"    # 📈
        elif trend_b_pct < -0.3:
            trend_b_emoji = "\U0001F4C9"    # 📉
    if trend_d_pct is not None:
        if trend_d_pct > 0.3:
            trend_d_emoji = "\U0001F4C8"    # 📈
        elif trend_d_pct < -0.3:
            trend_d_emoji = "\U0001F4C9"    # 📉

    report["trend_txt"] = trend_txt
    report["trend_icon"] = trend_icon
    report["trend_b_txt"] = trend_b_txt
    report["trend_b_pct"] = trend_b_pct
    report["trend_b_emoji"] = trend_b_emoji
    report["trend_d_txt"] = trend_d_txt
    report["trend_d_pct"] = trend_d_pct
    report["trend_d_emoji"] = trend_d_emoji

    log.info(
        "Insight: risparmio_b=%.2f€, risparmio_d=%.2f€, trend=%s",
        risparmio_b or 0, risparmio_d or 0, trend_txt or "N/D",
    )


# ──────────────────────────────────────────────────────────────────────────────
# ORCHESTRATORE
# ──────────────────────────────────────────────────────────────────────────────
def _run_radar() -> None:
    """Flusso completo Radar Benzina."""
    log.info("=== Radar Benzina v%s — avvio ===", VERSIONE)

    # 1. Configurazione
    carica_config()

    # 2. Download
    df_prezzi, df_impianti = scarica_dati()

    # 3. Elaborazione
    df, col_self, medie_naz = processa_dati(df_prezzi, df_impianti)

    # 4. Guard dataset vuoto
    if df.empty:
        raise DataValidationError(
            "Dataset vuoto dopo tutti i filtri — nessuna stazione self-service "
            "di Benzina/Gasolio trovata nei dati MIMIT."
        )

    # 5. Report
    report = genera_report_data(df, col_self, medie_naz)

    # 6. Storico medie giornaliere
    df_storico = aggiorna_storico(report["media_b"], report["media_d"])

    # 6b. Storico per-stazione (tracking completo per badge affidabilità)
    aggiorna_storico_stazioni(report, df)

    # 6c. Insight: risparmio e trend
    _arricchisci_report(report, df_storico)

    # 7. Grafico
    grafico = crea_grafico_trend(df_storico, COLORI)
    report["grafico_disponibile"] = grafico is not None
    if not report["grafico_disponibile"]:
        log.warning("Grafico non generato — index.html salvato senza immagine trend.")

    # 8. HTML
    corpo_html = genera_html(report)

    # Observability: contatori osservativi (no impatto logico)
    try:
        observability.set_counter("stazioni_sicilia_totali", int(len(df)))
        observability.set_counter("stazioni_incerto", int(df["incerto"].sum()))
        observability.set_counter("stazioni_valide", int((~df["incerto"]).sum()))
        observability.set_counter("top3_benzina_n", len(report.get("top3_b", [])))
        observability.set_counter("top3_gasolio_n", len(report.get("top3_d", [])))
        observability.set_counter("zone_n", len(report.get("zone", [])))
        observability.set_counter("grafico_disponibile", bool(report.get("grafico_disponibile")))
        observability.set_counter("run_hash", report.get("run_hash") or "")
    except Exception:
        pass  # observability non deve mai bloccare il flusso

    # Da qui in poi si scrivono i file pubblicati: ci si arriva solo se il report
    # è completo, altrimenti il sito resta all'ultima versione valida.

    # 9. GitHub Pages (index.html)
    salva_index_html(corpo_html, grafico)

    # 10. Data JSON per il frontend (public/data.json)
    salva_data_json(report, df_storico)

    # 11. Sicilia completa per ricerca globale (public/sicilia_completa.json)
    salva_sicilia_completa(df, report.get("affidabili"), report.get("run_hash"))

    log.info("=== Completato con successo ===")


def main() -> None:
    """Entry point — unico punto che chiama sys.exit."""
    observability.init_run()
    try:
        _run_radar()
        observability.finalize(phase="success")
    except ConfigError as e:
        log.error("ERRORE CONFIGURAZIONE: %s", e)
        observability.finalize(phase="failed", error=e)
        sys.exit(1)
    except DownloadError as e:
        log.error("ERRORE DI RETE: impossibile scaricare i dati dal MIMIT. %s", e)
        observability.finalize(phase="failed", error=e)
        sys.exit(1)
    except DataValidationError as e:
        log.error("ERRORE DATI: %s", e)
        observability.finalize(phase="failed", error=e)
        sys.exit(1)
    except SystemExit:
        raise
    except Exception as e:
        log.exception("CRASH TOTALE NON GESTITO — stacktrace completo:")
        observability.finalize(phase="failed", error=e)
        sys.exit(1)


if __name__ == "__main__":
    main()
