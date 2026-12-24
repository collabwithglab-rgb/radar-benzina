"""
core/processor.py — Pipeline di elaborazione dati Radar Benzina.

Contiene l'intera catena di trasformazione dal CSV grezzo al DataFrame
pronto per il report:
1.  Verifica colonne obbligatorie
2.  Pre-filtro self-service
3.  Normalizzazione idimpianto
4.  Merge prezzi + anagrafica
4a. Validazione colonne critiche post-merge
4b. Inizializzazione flag incerto (v6.9)
5.  Conversione prezzo (con guard % NaN)
6.  Filtro carburante (Benzina/Gasolio standard, esclusi premium)
7.  Deduplicazione cronologica
8.  Filtro staleness (tz-safe)
9.  Validazione coordinate (bounding box Sicilia)
10. Sanity check globale -> marca INCERTO
11. Outlier per-provincia IQR asimmetrico -> marca INCERTO
11b. Consistenza temporale vs storico per-stazione -> marca INCERTO
12. Diagnostica coerenza benzina/gasolio (log only)
13. Paracadute post-filtro
14. Normalizzazione testo
"""

import json
import logging
import math
import re
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from core.config import (
    DataValidationError,
    MAX_ANOMALIE_PERCENTUALE, MIN_ANOMALIE_ASSOLUTE,
    MIN_RIGHE_DATASET, MIN_RIGHE_SICILIA,
    OUTLIER_IQR_MULT_HI, OUTLIER_IQR_MULT_LO, INCOERENZA_B_D_SOGLIA,
    STALE_DAYS, SICILIA_LAT, SICILIA_LON, TIMEZONE,
    STORICO_IQR_FILE, STORICO_IQR_GIORNI,
    STORICO_STAZIONI_FILE,
    get_config,
)
from core.utils import normalizza_comune, fsync_rename
from core import observability

log = logging.getLogger("radar_benzina")

# Schemi CSV attesi — usati per schema drift detection (M2/T11)
_EXPECTED_COLS_PREZZI   = {"idimpianto", "desccarburante", "prezzo", "dtcomu"}
_EXPECTED_COLS_IMPIANTI = {"idimpianto", "comune", "provincia", "indirizzo",
                           "latitudine", "longitudine", "bandiera"}

# T17/M12: quarantena temporale — append-only jsonl per audit manuale
# di stazioni che hanno superato la soglia di consistenza temporale.
# Non viene mai letto dalla pipeline: serve solo a Giuseppe per controlli.
_QUARANTENA_TEMPORALE_FILE = Path("logs") / "quarantena_temporale.jsonl"


def _quarantena_temporale_append(
    *,
    idimpianto: str,
    comune: str,
    desccarburante: str,
    prezzo_oggi: float,
    mediana_storica: float,
    deviazione_pct: float,
) -> None:
    """
    Append non-bloccante di un evento di quarantena temporale.

    §6.6: best-effort, MAI solleva eccezioni. Una scrittura jsonl fallita
    non deve interrompere la pipeline (la marcatura INCERTO è già avvenuta
    a monte). La directory logs/ viene creata se mancante.
    """
    try:
        _QUARANTENA_TEMPORALE_FILE.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "ts": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "data": pd.Timestamp.now(tz=TIMEZONE).date().isoformat(),
            "idimpianto": idimpianto,
            "comune": comune,
            "desccarburante": desccarburante,
            "prezzo_oggi": round(prezzo_oggi, 4),
            "mediana_storica": round(mediana_storica, 4),
            "deviazione_pct": round(deviazione_pct, 2),
        }
        with _QUARANTENA_TEMPORALE_FILE.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
    except Exception as e:
        log.warning("Quarantena temporale: append fallito (non-fatal): %s", e)

# ──────────────────────────────────────────────────────────────────────────────
# FUNZIONI INTERNE
# ──────────────────────────────────────────────────────────────────────────────

def _trova_colonna_self(df: pd.DataFrame) -> str:
    """Rileva la colonna self-service nel CSV prezzi (varianti MIMIT storiche)."""
    col = next(
        (c for c in ["isself", "is_self", "self", "tiposervizio"] if c in df.columns),
        None,
    )
    if col is None:
        raise DataValidationError(
            "Colonna self-service non trovata nel CSV MIMIT "
            "(cercate: isself, is_self, self, tiposervizio). "
            "Impossibile separare Self da Servito: il report sarebbe statisticamente invalido."
        )
    log.info("Colonna self-service rilevata: '%s'", col)
    return col


def _sanity_check_prezzi(df: pd.DataFrame) -> pd.DataFrame:
    """
    Range assoluto per carburante.
    v6.9: le anomalie isolate vengono MARCATE (incerto=True) anziché scartate,
    per poterle mostrare con badge INCERTO nel report.
    L'allarme per anomalie di massa (>soglia%) resta invariato e blocca il pipeline.
    """
    cfg = get_config()
    log.info("Sanity check prezzi in corso...")
    anomalie_idx = pd.Index([], dtype=df.index.dtype)

    for chiave, (vmin, vmax) in cfg.range_prezzi.items():
        mask     = df["desccarburante"].str.contains(chiave, case=False, na=False)
        anomalie = df[mask & ((df["prezzo"] < vmin) | (df["prezzo"] > vmax))]
        anomalie_idx = anomalie_idx.union(anomalie.index)
        if not anomalie.empty:
            log.warning(
                "  %s: %d anomalie (range %.2f-%.2f)",
                chiave.capitalize(), len(anomalie), vmin, vmax,
            )
        # B11: crash se il singolo carburante supera la soglia (più sensibile del check globale)
        n_carb = int(mask.sum())
        if n_carb > 0 and len(anomalie) >= MIN_ANOMALIE_ASSOLUTE:
            pct_carb = len(anomalie) / n_carb * 100
            if pct_carb >= MAX_ANOMALIE_PERCENTUALE:
                raise DataValidationError(
                    f"ALLARME {chiave}: {len(anomalie)}/{n_carb} prezzi fuori scala "
                    f"({pct_carb:.1f}% >= soglia {MAX_ANOMALIE_PERCENTUALE}%). "
                    "Errore strutturale nel CSV MIMIT per questo carburante."
                )

    totale      = len(anomalie_idx)
    n           = len(df)
    soglia      = int(n * MAX_ANOMALIE_PERCENTUALE / 100)
    percentuale = (totale / n * 100) if n > 0 else 0

    if totale > 0 and totale >= soglia and totale >= MIN_ANOMALIE_ASSOLUTE:
        df_an = df.loc[anomalie_idx]
        for carb in cfg.range_prezzi:
            p = df_an[
                df_an["desccarburante"].str.contains(carb, case=False, na=False)
            ]["prezzo"]
            if not p.empty:
                log.error(
                    "  %s anomali -> min=%.3f median=%.3f max=%.3f (n=%d)",
                    carb.capitalize(), p.min(), p.median(), p.max(), len(p),
                )
        raise DataValidationError(
            f"ALLARME: {totale} prezzi fuori scala ({percentuale:.1f}% >= soglia "
            f"{MAX_ANOMALIE_PERCENTUALE}%). Errore strutturale nel CSV MIMIT."
        )

    if totale > 0:
        df.loc[anomalie_idx, "incerto"] = True
        log.info(
            "Marcate %d anomalie isolate come INCERTO (%.2f%% del dataset).",
            totale, percentuale,
        )
        # Observability: audit trail per ogni anomalia range (safe, non-bloccante)
        try:
            observability.count("range_outliers", totale)
            for idx in anomalie_idx:
                row = df.loc[idx]
                observability.log_anomaly(
                    "range_outlier",
                    idimpianto=row.get("idimpianto"),
                    bandiera=row.get("bandiera"),
                    carburante=row.get("desccarburante"),
                    prezzo=float(row.get("prezzo")) if pd.notna(row.get("prezzo")) else None,
                    provincia=row.get("provincia"),
                )
        except Exception:
            pass
    else:
        log.info("Nessuna anomalia rilevata.")
    return df


def _carica_storico_iqr() -> dict:
    """Carica lo storico IQR per-provincia (rolling 7 giorni)."""
    if not STORICO_IQR_FILE.exists():
        return {}
    try:
        return json.loads(STORICO_IQR_FILE.read_text(encoding="utf-8"))
    except Exception as e:
        log.warning("storico_iqr.json: errore lettura (%s) — IQR rolling disattivato.", e)
        return {}


def _salva_storico_iqr(storico: dict, iqr_oggi: dict) -> None:
    """Salva l'IQR di oggi e purga date oltre STORICO_IQR_GIORNI."""
    oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()
    storico[oggi] = iqr_oggi
    date_ordinate = sorted(storico.keys(), reverse=True)
    for d in date_ordinate[STORICO_IQR_GIORNI:]:
        del storico[d]
    try:
        tmp = STORICO_IQR_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(storico, indent=2), encoding="utf-8")
        fsync_rename(tmp, STORICO_IQR_FILE)
        log.info("Storico IQR aggiornato: %d giorni in archivio.", len(storico))
    except Exception as e:
        log.warning("storico_iqr.json: errore scrittura: %s", e)


def _filtra_outlier_provincia(df: pd.DataFrame) -> pd.DataFrame:
    """
    Outlier statistico per-provincia e per-tipo carburante.
    v6.9.3: IQR stabilizzato con rolling mediana su 7 giorni.
    Usa Q1/Q3 di oggi ma la larghezza IQR è la mediana degli ultimi 7 giorni,
    per evitare che variazioni giornaliere causino oscillazioni nel set INCERTO.
    Gruppi con < 4 campioni saltati (IQR non affidabile su serie micro).
    """
    if "provincia" not in df.columns:
        log.warning("Colonna 'provincia' assente — filtro outlier per-provincia saltato.")
        return df

    storico_iqr = _carica_storico_iqr()
    iqr_oggi: dict[str, float] = {}
    da_mark: list[pd.Index] = []

    tipo_base = df["desccarburante"].str.contains(
        "benzina", case=False, na=False
    ).map({True: "benzina", False: "gasolio"})

    for (prov, tipo), grp in df.groupby(
        [df["provincia"], tipo_base], sort=False, observed=True
    ):
        # B1/T02: Q1/Q3 calcolati solo su righe non già INCERTO (step 10)
        # evita che outlier estremi del sanity check distorcano i quartili
        grp_pulito = grp[~grp["incerto"]]
        if len(grp_pulito) < 4:
            continue
        q1, q3 = grp_pulito["prezzo"].quantile(0.25), grp_pulito["prezzo"].quantile(0.75)
        iqr_corrente = q3 - q1

        chiave = f"{prov}_{tipo.lower()}"
        iqr_oggi[chiave] = round(float(iqr_corrente), 6)

        # IQR rolling: usa la mediana degli ultimi N giorni se disponibile (≥3 giorni)
        iqr_storici = [
            day_data[chiave]
            for day_data in storico_iqr.values()
            if isinstance(day_data, dict) and chiave in day_data
        ]
        if len(iqr_storici) >= 3:
            iqr = pd.Series(iqr_storici + [float(iqr_corrente)]).median()
            log.debug(
                "IQR rolling (%s): corrente=%.4f, rolling mediana=%.4f (da %d giorni)",
                chiave, iqr_corrente, iqr, len(iqr_storici),
            )
        else:
            iqr = iqr_corrente

        if iqr == 0:
            continue
        lb = q1 - OUTLIER_IQR_MULT_LO * iqr
        ub = q3 + OUTLIER_IQR_MULT_HI * iqr
        outliers = grp_pulito[(grp_pulito["prezzo"] < lb) | (grp_pulito["prezzo"] > ub)]
        if not outliers.empty:
            log.info(
                "Outlier per-provincia: (%s, %s) → %d marcati INCERTO "
                "[bound %.3f–%.3f, IQR=%.3f (rolling), mediana=%.3f]",
                prov, tipo, len(outliers), lb, ub, iqr, grp_pulito["prezzo"].median(),
            )
            da_mark.append(outliers.index)
            # Observability: audit trail per ogni outlier IQR (safe)
            try:
                for idx, row in outliers.iterrows():
                    observability.log_anomaly(
                        "iqr_outlier",
                        idimpianto=row.get("idimpianto"),
                        bandiera=row.get("bandiera"),
                        provincia=prov,
                        carburante=tipo,
                        prezzo=float(row.get("prezzo")) if pd.notna(row.get("prezzo")) else None,
                        lb=round(float(lb), 4),
                        ub=round(float(ub), 4),
                        iqr=round(float(iqr), 4),
                    )
            except Exception:
                pass

    # Salva IQR di oggi per le prossime run
    _salva_storico_iqr(storico_iqr, iqr_oggi)

    if da_mark:
        tutti_gli_outlier = [label for sotto_indice in da_mark for label in sotto_indice]
        df.loc[tutti_gli_outlier, "incerto"] = True
        log.info(
            "Filtro outlier per-provincia: marcati %d prezzi anomali come INCERTO.",
            len(tutti_gli_outlier),
        )
        try:
            observability.count("iqr_outliers", len(tutti_gli_outlier))
        except Exception:
            pass
    else:
        log.info("Filtro outlier per-provincia: nessun outlier trovato.")

    return df


def _check_consistenza_temporale(df: pd.DataFrame) -> pd.DataFrame:
    """
    Confronta il prezzo di oggi per ogni stazione con la mediana dei giorni
    recenti (ultimi 14 giorni puliti da storico_stazioni.json). Se la
    deviazione supera il 10%, marca la stazione come INCERTO.

    Questo check cattura errori di data entry al MIMIT che passano
    indenni attraverso range check e IQR (es. 1.689 → 1.389 typo).

    Requisiti minimi:
    - storico con almeno 3 giorni puliti negli ultimi 14 giorni per la stazione
    - Solo stazioni gia tracciate (nuove stazioni = nessun confronto = safe)

    Non solleva eccezioni: se lo storico e illeggibile, logga e prosegue.
    """
    if not STORICO_STAZIONI_FILE.exists():
        log.info("Consistenza temporale: storico_stazioni.json assente — check saltato.")
        return df

    try:
        raw = STORICO_STAZIONI_FILE.read_text(encoding="utf-8")
        storico = json.loads(raw) if raw.strip() else {}
    except Exception as e:
        log.warning("Consistenza temporale: errore lettura storico (%s) — check saltato.", e)
        return df

    oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()
    date_recenti = [
        d for d in sorted(storico.keys(), reverse=True)
        if isinstance(d, str) and d < oggi
    ][:14]

    if len(date_recenti) < 3:
        log.info(
            "Consistenza temporale: storico recente insufficiente (%d giorni < oggi, minimo 3) — check saltato.",
            len(date_recenti),
        )
        return df

    # Costruisce lookup: chiave_stazione → lista prezzi puliti degli ultimi 14 giorni
    prezzi_storici: dict[str, list[float]] = {}
    for data_giorno in date_recenti:
        stazioni = storico.get(data_giorno)
        if not isinstance(stazioni, dict):
            continue
        for chiave, info in stazioni.items():
            if not isinstance(info, dict):
                continue
            if info.get("i", False):
                continue
            p = info.get("p")
            if p is None:
                continue
            try:
                pf = float(p)
            except (TypeError, ValueError):
                continue
            if math.isfinite(pf) and pf > 0:
                prezzi_storici.setdefault(chiave, []).append(pf)

    if not prezzi_storici:
        log.info("Consistenza temporale: nessun dato storico pulito utilizzabile — check saltato.")
        return df

    # Soglia deviazione: 10% dalla mediana storica
    SOGLIA_DEVIAZIONE = 0.10
    MIN_OSSERVAZIONI = 3

    da_marcare = []
    n_confrontati = 0

    # B2/T01: itera solo su righe non già INCERTO (evita doppia marcatura e log duplicati)
    for idx, row in df[~df["incerto"]].iterrows():
        id_imp = str(row.get("idimpianto", "")).strip()
        if not id_imp:
            continue
        desc = str(row.get("desccarburante", "")).lower()
        carb = "B" if "benzina" in desc else "G"
        chiave = f"{id_imp}_{carb}"

        storici = prezzi_storici.get(chiave)
        if storici is None or len(storici) < MIN_OSSERVAZIONI:
            continue

        mediana_storica = pd.Series(storici).median()
        if mediana_storica <= 0:
            continue

        prezzo_oggi = row["prezzo"]
        if pd.isna(prezzo_oggi):
            continue

        n_confrontati += 1
        deviazione = abs(prezzo_oggi - mediana_storica) / mediana_storica

        if deviazione > SOGLIA_DEVIAZIONE:
            da_marcare.append(idx)
            log.warning(
                "Consistenza temporale: stazione %s (%s) prezzo=%.3f, "
                "mediana storica=%.3f, deviazione=%.1f%% — marcata INCERTO.",
                id_imp, carb, prezzo_oggi, mediana_storica, deviazione * 100,
            )
            try:
                observability.log_anomaly(
                    "temporal_outlier",
                    idimpianto=id_imp,
                    carburante=carb,
                    prezzo_oggi=round(float(prezzo_oggi), 4),
                    mediana_storica=round(float(mediana_storica), 4),
                    deviazione_pct=round(float(deviazione * 100), 1),
                    n_osservazioni=len(storici),
                )
            except Exception:
                pass
            # T17/M12: quarantena temporale — append jsonl per audit manuale
            _quarantena_temporale_append(
                idimpianto=id_imp,
                comune=str(row.get("comune", "")),
                desccarburante=str(row.get("desccarburante", "")),
                prezzo_oggi=float(prezzo_oggi),
                mediana_storica=float(mediana_storica),
                deviazione_pct=float(deviazione * 100),
            )

    if da_marcare:
        df.loc[da_marcare, "incerto"] = True
        log.info(
            "Consistenza temporale: %d stazioni marcate INCERTO su %d confrontate "
            "(deviazione >%.0f%% dalla mediana storica).",
            len(da_marcare), n_confrontati, SOGLIA_DEVIAZIONE * 100,
        )
        try:
            observability.count("temporal_outliers", len(da_marcare))
        except Exception:
            pass
    else:
        log.info(
            "Consistenza temporale: %d stazioni confrontate, nessuna anomalia.",
            n_confrontati,
        )

    return df


def _controlla_incoerenza_carburanti(df: pd.DataFrame) -> None:
    """
    Diagnostica LOG-ONLY: segnala impianti con benzina < gasolio di oltre soglia.
    NON rimuove dati. In Italia 2025-26 il gasolio è spesso più caro della benzina.
    """
    mask_b = df["desccarburante"].str.contains("benzina", case=False, na=False)
    mask_d = df["desccarburante"].str.contains("gasolio", case=False, na=False)
    df_b   = df[mask_b][["idimpianto", "prezzo"]].rename(columns={"prezzo": "p_benz"})
    df_d   = df[mask_d][["idimpianto", "prezzo"]].rename(columns={"prezzo": "p_dies"})
    joined = pd.merge(df_b, df_d, on="idimpianto", how="inner")
    if joined.empty:
        return
    joined["diff"]  = joined["p_benz"] - joined["p_dies"]
    incoerenti      = joined[joined["diff"] < INCOERENZA_B_D_SOGLIA]
    if not incoerenti.empty:
        log.warning(
            "Diagnostica coerenza B/D: %d impianti con benzina < gasolio di >%.2f €/L "
            "(diff min=%.3f, max=%.3f). "
            "In Italia 2025-26 questo può essere normale — nessun dato rimosso.",
            len(incoerenti),
            abs(INCOERENZA_B_D_SOGLIA),
            incoerenti["diff"].min(),
            incoerenti["diff"].max(),
        )


def _filtra_coordinate_valide(df: pd.DataFrame) -> pd.DataFrame:
    """Scarta stazioni fuori dalle province siciliane o fuori dal bounding box Sicilia."""
    df = df.copy()
    if "provincia" in df.columns:
        df["provincia"] = df["provincia"].fillna("").astype(str).str.strip().str.upper()
        mask_prov = df["provincia"].isin(get_config().province_sicilia)
    else:
        mask_prov = pd.Series(True, index=df.index)

    col_lat = next((c for c in ["latitudine", "lat"] if c in df.columns), None)
    col_lon = next((c for c in ["longitudine", "lon"] if c in df.columns), None)
    if not (col_lat and col_lon):
        log.warning("Colonne coordinate non trovate — applicato solo filtro province Sicilia.")
        return df[mask_prov].copy()

    df[col_lat] = pd.to_numeric(df[col_lat], errors="coerce")
    df[col_lon] = pd.to_numeric(df[col_lon], errors="coerce")
    n_fuori_prov = int((~mask_prov).sum())
    n_nan_coord = int((mask_prov & (df[col_lat].isna() | df[col_lon].isna())).sum())
    mask_valide = (
        mask_prov & df[col_lat].between(*SICILIA_LAT) & df[col_lon].between(*SICILIA_LON)
    )
    n_scartate  = int((~mask_valide).sum())
    n_fuori_box = n_scartate - n_fuori_prov - n_nan_coord
    if n_scartate:
        log.info(
            "Validazione Sicilia + coordinate: scartate %d stazioni "
            "(%d fuori province siciliane + %d coordinate mancanti + %d fuori bounding box).",
            n_scartate, n_fuori_prov, n_nan_coord, n_fuori_box,
        )
    else:
        log.info("Validazione Sicilia + coordinate: tutte le stazioni sono dentro la Sicilia.")
    return df[mask_valide].copy()


# ──────────────────────────────────────────────────────────────────────────────
# API PUBBLICA
# ──────────────────────────────────────────────────────────────────────────────

def processa_dati(
    df_prezzi: pd.DataFrame,
    df_impianti: pd.DataFrame,
) -> tuple[pd.DataFrame, str, dict[str, float]]:
    """
    Pipeline dati completa — ordine critico (v6.9.3):
    1-14 steps documented in module docstring.
    Restituisce (DataFrame elaborato, nome colonna self-service, medie nazionali).
    """
    for nome, frame in [("prezzi", df_prezzi), ("impianti", df_impianti)]:
        if "idimpianto" not in frame.columns:
            raise DataValidationError(
                f"'idimpianto' non trovata in {nome} — formato MIMIT cambiato?"
            )

    # M2/T11: schema drift detection — log warning se colonne attese mancano o ne appaiono di nuove
    for nome, frame, expected in [
        ("prezzi",   df_prezzi,   _EXPECTED_COLS_PREZZI),
        ("impianti", df_impianti, _EXPECTED_COLS_IMPIANTI),
    ]:
        mancanti_attese = expected - set(frame.columns)
        nuove_cols      = set(frame.columns) - expected
        if mancanti_attese:
            log.warning("Schema drift CSV %s: colonne attese mancanti: %s", nome, mancanti_attese)
            try:
                observability.flag(f"schema_drift_{nome}")
            except Exception:
                pass
        if nuove_cols:
            log.info("Schema CSV %s: colonne non attese (probabilmente nuovi campi MIMIT): %s", nome, nuove_cols)

    # 2. Pre-filtro self-service
    col_self   = _trova_colonna_self(df_prezzi)
    n_pre_self = len(df_prezzi)
    df_prezzi  = df_prezzi[
        df_prezzi[col_self].astype(str).str.strip().str.upper().isin(["1", "SELF"])
    ].copy()
    log.info(
        "Pre-filtro self-service su CSV prezzi: %d → %d righe (scartate %d Servito).",
        n_pre_self, len(df_prezzi), n_pre_self - len(df_prezzi),
    )

    # 3. Normalizzazione idimpianto
    for frame in (df_prezzi, df_impianti):
        frame["idimpianto"] = (
            frame["idimpianto"]
            .astype(str).str.strip().str.lstrip("0").replace("", "0")
        )

    # 4. Merge
    n_prezzi_pre_merge = len(df_prezzi)
    df = pd.merge(df_prezzi, df_impianti, on="idimpianto", how="inner")
    n_persi_merge = n_prezzi_pre_merge - len(df)
    pct_persi = (n_persi_merge / n_prezzi_pre_merge * 100) if n_prezzi_pre_merge else 0
    log.info(
        "Merge: %d → %d righe (%d prezzi senza anagrafica, %.1f%%).",
        n_prezzi_pre_merge, len(df), n_persi_merge, pct_persi,
    )
    if pct_persi > 10:
        log.warning(
            "ATTENZIONE: %.1f%% dei prezzi non ha corrispondenza in anagrafica — "
            "possibile disallineamento tra i due CSV MIMIT.",
            pct_persi,
        )
    if "prezzo" not in df.columns:
        raise DataValidationError(
            "'prezzo' assente dopo il merge — CSV prezzi ha cambiato nome colonna?"
        )
    # 4a. Validazione colonne critiche post-merge
    _COLONNE_CRITICHE = ["desccarburante", "provincia", "comune", "latitudine", "longitudine"]
    mancanti = [c for c in _COLONNE_CRITICHE if c not in df.columns]
    if mancanti:
        raise DataValidationError(
            f"Colonne critiche mancanti dopo il merge: {mancanti}. "
            "Formato CSV MIMIT cambiato? Verificare anagrafica_impianti_attivi.csv."
        )
    if len(df) < MIN_RIGHE_DATASET:
        raise DataValidationError(
            f"Dataset troppo piccolo ({len(df)} righe). Possibile errore MIMIT."
        )

    # 4b. Inizializzazione flag incerto — PRIMA dei filtri statistici (v6.9)
    df["incerto"] = False

    # 5. Conversione prezzo
    n_pre_conv    = len(df)
    df["prezzo"]  = pd.to_numeric(df["prezzo"], errors="coerce").replace(
        [float("inf"), float("-inf")], float("nan")
    )
    nan_scartati  = int(df["prezzo"].isna().sum())
    df = df.dropna(subset=["prezzo"])
    pct_nan = (nan_scartati / n_pre_conv * 100) if n_pre_conv > 0 else 0
    log.info(
        "Prezzi validi: %s | Scartati per formato errato: %s (%.1f%%)",
        f"{len(df):,}".replace(",", "."),
        f"{nan_scartati:,}".replace(",", "."),
        pct_nan,
    )
    if pct_nan > 20:
        raise DataValidationError(
            f"ALLARME: {pct_nan:.1f}% dei prezzi non numerici ({nan_scartati} su {n_pre_conv}). "
            "Probabile cambio formato o encoding nel CSV MIMIT."
        )
    elif pct_nan > 5:
        log.warning(
            "ATTENZIONE: %.1f%% dei prezzi non numerici — possibile anomalia nel CSV MIMIT.",
            pct_nan,
        )

    # 6. Filtro carburante (solo standard, escluse varianti premium)
    _PREMIUM_KW = (
        r"100\s*ott|v.?power|suprema|speciale|excellium|blu\s*diesel|hi.?q|"
        r"premium|ultimate|pulito|perform|ecoplus|oro\s*diesel|alpino|artico|"
        r"racing|blue\s*super|hvo|gtl|energy|\bplus\b"
    )
    mask_carb_base = df["desccarburante"].str.contains(
        r"\b(?:benzina|gasolio)\b", case=False, regex=True, na=False
    )
    mask_premium   = df["desccarburante"].str.contains(
        _PREMIUM_KW, case=False, regex=True, na=False
    )
    # Il MIMIT chiama i carburanti normali esattamente "Benzina" e "Gasolio":
    # ogni altro nome (es. "Benzina WR 100", "Gasolio Gelo") è un prodotto speciale.
    # La lista di parole chiave resta come riserva se i nomi ufficiali cambiano.
    nomi = df["desccarburante"].fillna("").astype(str).str.strip().str.lower()
    if (nomi == "benzina").any() and (nomi == "gasolio").any():
        mask_standard = nomi.isin(["benzina", "gasolio"])
    else:
        log.warning(
            "Nomi 'Benzina'/'Gasolio' assenti nel CSV: filtro carburante per parole chiave."
        )
        mask_standard = mask_carb_base & ~mask_premium
    n_premium = int((mask_carb_base & ~mask_standard).sum())
    df = df[mask_standard].copy()
    if n_premium:
        log.info(
            "Dopo filtro carburante: %d righe (Benzina/Gasolio standard, esclusi %d premium).",
            len(df), n_premium,
        )
    else:
        log.info("Dopo filtro carburante: %d righe (Benzina/Gasolio)", len(df))

    # 7. Deduplicazione cronologica
    if "dtcomu" in df.columns:
        df["dtcomu"] = pd.to_datetime(df["dtcomu"], dayfirst=True, errors="coerce")
        n_nan = df["dtcomu"].isna().sum()
        if n_nan:
            log.warning(
                "dtcomu: %d valori non parsabili (usati per dedup ma saranno "
                "esclusi dal filtro staleness).",
                n_nan,
            )
        df = df.sort_values(
            ["idimpianto", "dtcomu"], ascending=[True, False],
            na_position="last", kind="stable",
        )
        log.info("Ordinamento cronologico per dtcomu applicato.")
    else:
        log.warning("Colonna 'dtcomu' non trovata — dedup sull'ordine originale del CSV.")

    df["_carb_base"] = df["desccarburante"].str.contains(
        "benzina", case=False, na=False
    ).map({True: "benzina", False: "gasolio"})

    # M6/T14: detect duplicati intra-stazione con stesso dtcomu ma prezzi divergenti
    if "dtcomu" in df.columns:
        dup_ts = df[df["dtcomu"].notna() & df.duplicated(
            subset=["idimpianto", "_carb_base", "dtcomu"], keep=False
        )]
        if not dup_ts.empty:
            n_conflicting = sum(
                1 for _, g in dup_ts.groupby(["idimpianto", "_carb_base", "dtcomu"])
                if g["prezzo"].nunique() > 1
            )
            if n_conflicting:
                log.warning(
                    "MIMIT: %d stazioni con prezzi divergenti a parità di dtcomu — "
                    "dedup mantiene il più recente (sort DESC).",
                    n_conflicting,
                )
                try:
                    observability.count("mimit_duplicati_dtcomu", n_conflicting)
                except Exception:
                    pass

    n_pre  = len(df)
    df     = df.drop_duplicates(
        subset=["idimpianto", "_carb_base"], keep="first"
    ).drop(columns=["_carb_base"]).copy()
    n_dedup = n_pre - len(df)
    if n_dedup:
        log.info(
            "Deduplicazione: rimossi %d doppioni (%d → %d righe).",
            n_dedup, n_pre, len(df),
        )

    # 8. Filtro staleness
    # Invariante tz dtcomu (verificato 2026-05-10 sui CSV reali MIMIT):
    #   formato "DD/MM/YYYY HH:MM:SS" SENZA indicatore tz, valori coerenti con
    #   orari locali Europe/Rome (pattern 00:00:xx cron notturno, 13:00 / 23:28
    #   non plausibili in UTC). Trattiamo dtcomu come naive=Europe/Rome locale
    #   e confrontiamo con now_naive ottenuto a sua volta come Europe/Rome.
    # Il sanity check "futuro impossibile" sotto rileverebbe un eventuale switch
    # MIMIT a UTC (delta di +1h/+2h → max(dtcomu) > now_naive + 2h).
    # FIX v6.8.1: normalizza tutto a naive prima del confronto per evitare
    # TypeError su DataFrame con date miste aware/naive (possibile nei CSV MIMIT).
    if "dtcomu" in df.columns:
        cutoff       = pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=STALE_DAYS)
        cutoff_naive = cutoff.replace(tzinfo=None)

        # Rimuove tz se presente (tz_localize(None) su Series già naive lancia errore)
        if df["dtcomu"].dt.tz is not None:
            df = df.copy()
            df["dtcomu"] = df["dtcomu"].dt.tz_localize(None)

        n_pre       = len(df)
        n_nan_dt    = int(df["dtcomu"].isna().sum())
        df          = df[df["dtcomu"].notna() & (df["dtcomu"] >= cutoff_naive)].copy()
        n_scartate  = n_pre - len(df)
        n_stale     = n_scartate - n_nan_dt
        log.info(
            "Filtro staleness (%d gg): %d → %d righe "
            "(scartate %d: %d data non parsabile + %d aggiornamento >%d gg).",
            STALE_DAYS, n_pre, len(df), n_scartate, n_nan_dt, n_stale, STALE_DAYS,
        )

        # 8c. Colonna giorni_fa — sorgente di verità unica per badge freschezza.
        # Calcolata una sola volta qui; consumata da report.py (top3/zone)
        # e da sender.py (sicilia_completa.json) senza ricalcoli divergenti.
        # Int nativo (nessun NaT residuo dopo il filtro staleness).
        now_naive = pd.Timestamp.now(tz=TIMEZONE).replace(tzinfo=None)
        df["giorni_fa"] = (now_naive - df["dtcomu"]).dt.days.clip(lower=0).astype(int)

        # M1/T10: freshness check — segnala se tutto il feed è molto vecchio
        max_dt = df["dtcomu"].max()
        if pd.notna(max_dt):
            delta_max = (now_naive - max_dt).days
            if delta_max > 7:
                log.warning(
                    "MIMIT feed stale critico: aggiornamento più recente è %d giorni fa (%s). "
                    "Possibile blocco feed MIMIT.",
                    delta_max, max_dt.date(),
                )
                try:
                    observability.flag("mimit_feed_stale_critico")
                except Exception:
                    pass

            # T08/B5: sanity check tz dtcomu — futuro impossibile.
            # Se max(dtcomu) > now_naive + 2h, l'assunzione "dtcomu è
            # Europe/Rome locale" non regge più (probabile switch MIMIT a UTC
            # o errore upstream). Solo log+flag, no crash (§6.6 best-effort).
            futuro_secondi = (max_dt - now_naive).total_seconds()
            if futuro_secondi > 2 * 3600:
                log.warning(
                    "MIMIT dtcomu nel futuro: max=%s, now=%s (+%.1fh). "
                    "Possibile cambio tz upstream (UTC vs Europe/Rome) — "
                    "verificare calcolo giorni_fa.",
                    max_dt, now_naive, futuro_secondi / 3600,
                )
                try:
                    observability.flag("mimit_dtcomu_tz_drift")
                except Exception:
                    pass
    else:
        log.warning("Colonna 'dtcomu' non trovata — filtro staleness saltato.")
        df["giorni_fa"] = None

    # 8b. Medie nazionali (PRIMA del filtro Sicilia — tutto il dataset Italia)
    #     Mediana per carburante, con filtro range per escludere prezzi assurdi.
    #     La mediana è già robusta agli outlier, il range è solo una safety net.
    #     NOTA: incerto è tutto False a questo punto (marcato solo ai step 10-11),
    #     quindi non viene filtrato — il range + mediana è sufficiente.
    cfg_naz = get_config()
    medie_nazionali: dict[str, float] = {}
    for carb, (vmin, vmax) in cfg_naz.range_prezzi.items():
        mask_carb  = df["desccarburante"].str.contains(carb, case=False, na=False)
        mask_range = df["prezzo"].between(vmin, vmax)
        serie      = df.loc[mask_carb & mask_range, "prezzo"]
        medie_nazionali[carb] = serie.median() if not serie.empty else float("nan")
        log.info(
            "Media nazionale %s: %.3f €/L (mediana, n=%d, range %.2f–%.2f)",
            carb.capitalize(), medie_nazionali[carb], len(serie), vmin, vmax,
        )

    # 9. Validazione coordinate
    df = _filtra_coordinate_valide(df)

    # 10. Sanity check globale (v6.9: marca anomalie come INCERTO anziché rimuoverle)
    df = _sanity_check_prezzi(df)

    # 11. Outlier per-provincia (v6.9: marca come INCERTO anziché rimuoverli)
    df = _filtra_outlier_provincia(df)

    # 11b. Consistenza temporale: confronta ogni stazione con il suo storico.
    # Cattura errori di data entry che passano indenni attraverso range e IQR.
    df = _check_consistenza_temporale(df)

    # M9/T13: diagnosi premium leak — prezzi validi >2.20 €/L che hanno passato il filtro carburante
    _SOGLIA_LEAK_PREMIUM = 2.20
    df_costosi = df.loc[~df["incerto"] & (df["prezzo"] > _SOGLIA_LEAK_PREMIUM), "desccarburante"]
    if not df_costosi.empty:
        top5 = df_costosi.value_counts().head(5).to_dict()
        log.info(
            "Diagnosi premium leak: %d stazioni valide con prezzo >%.2f €/L — descrizioni top5: %s",
            len(df_costosi), _SOGLIA_LEAK_PREMIUM, top5,
        )

    # 12. Diagnostica coerenza (log only, nessuna rimozione)
    _controlla_incoerenza_carburanti(df)

    # 13. Paracadute post-filtro (v6.9.3: crash solo se anche il totale è scarso)
    n_totale = len(df)
    n_valide = int((~df["incerto"]).sum())

    # M3/T12: incerto_massivo — anomalia sistemica se >50% delle righe sono INCERTO
    n_incerto_tot = n_totale - n_valide
    if n_totale > 0 and n_incerto_tot / n_totale > 0.50:
        log.warning(
            "ATTENZIONE incerto_massivo: %d/%d righe marcate INCERTO (%.0f%%) — "
            "possibile anomalia sistemica nel CSV MIMIT.",
            n_incerto_tot, n_totale, n_incerto_tot / n_totale * 100,
        )
        try:
            observability.flag("incerto_massivo")
        except Exception:
            pass

    for carb_nome in ("benzina", "gasolio"):
        sub = df[df["desccarburante"].str.contains(carb_nome, case=False, na=False)]
        if len(sub) > 0:
            n_inc_c = int(sub["incerto"].sum())
            if n_inc_c / len(sub) > 0.50:
                log.warning(
                    "ATTENZIONE incerto_massivo_%s: %d/%d righe marcate INCERTO (%.0f%%).",
                    carb_nome, n_inc_c, len(sub), n_inc_c / len(sub) * 100,
                )
                try:
                    observability.flag(f"incerto_massivo_{carb_nome}")
                except Exception:
                    pass

    if n_valide < MIN_RIGHE_SICILIA:
        if n_totale >= MIN_RIGHE_SICILIA * 2:
            # Dataset abbondante ma troppi INCERTO (es. distribuzione bimodale).
            # La mediana sulle righe valide resta statisticamente affidabile.
            log.warning(
                "ATTENZIONE: solo %d righe valide su %d totali (%.1f%% marcate INCERTO). "
                "Possibile distribuzione bimodale. Il report prosegue con le righe pulite.",
                n_valide, n_totale, (n_totale - n_valide) / n_totale * 100,
            )
        else:
            raise DataValidationError(
                f"Dataset siciliano insufficiente ({n_valide} righe valide su {n_totale} totali, "
                f"minimo atteso {MIN_RIGHE_SICILIA}). "
                "Possibile errore MIMIT, filtro geografico troppo aggressivo o anomalie di massa."
            )

    # 14. Normalizzazione testo
    df["comune_norm"] = df["comune"].fillna("").apply(normalizza_comune)
    df["indirizzo"]   = df["indirizzo"].fillna("N/D")
    df["bandiera"]    = df["bandiera"].fillna("Pompa Bianca")

    # 14b. Canary encoding: early warning su encoding mismatch MIMIT.
    # Se in tutta la Sicilia non compare un solo accento nei nomi comune
    # (Palermo→Palermo, ma Acireale, Caltanissetta, Enna... hanno accenti
    # in varianti come "Sant'Agata", "Santo Stefano di Quisquìna") il parser
    # ha probabilmente letto il CSV con l'encoding sbagliato.
    sample = df["comune"].dropna().astype(str).str.cat(sep=" ")
    if sample:
        if re.search(r"Ã[\x80-\xbf]|\ufffd", sample):
            log.warning(
                "Canary encoding: rilevato mojibake in 'comune' — "
                "possibile mismatch UTF-8/latin1 nei CSV MIMIT."
            )
            try:
                observability.flag("encoding_mojibake")
            except Exception:
                pass
        elif not any(ch in sample.lower() for ch in "àèéìíòóùú"):
            log.warning(
                "Canary encoding: nessun carattere accentato in 'comune' — "
                "possibile encoding mismatch MIMIT."
            )

    n_incerte = int(df["incerto"].sum())
    log.info(
        "Dataset finale: %d righe (di cui %d marcate INCERTO) — self-service Benzina/Gasolio",
        len(df), n_incerte,
    )
    return df, col_self, medie_nazionali
