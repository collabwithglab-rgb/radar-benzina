"""
grafico.py — Modulo visivo di Radar Benzina (Apple Card Style v6.1)
Responsabilità esclusiva: ricevere i dati storici già tipizzati e la palette
colori, generare un grafico premium Apple/Fintech e restituire un buffer PNG
in memoria.

Separation of Concerns:
  - NON conosce né importa nulla da main.py.
  - NON gestisce CSV, SMTP, Jinja2 o configurazione.
  - Riceve un DataFrame già pulito + palette dict → restituisce io.BytesIO.

v6.1 (rispetto a v6.0):
  - Dissolvenza a sinistra: le linee partono trasparenti e diventano
    piene nel primo 15% del grafico (LineCollection con alpha gradient).
  - Pill "vecchio prezzo" a sinistra: toni spenti (verde scuro per benzina,
    marrone per gasolio) con prezzo arrotondato per difetto a 2 decimali.
  - Pill "prezzo oggi" a destra: toni vivaci con prezzo troncato a 1 dec.
  - Anti-overlap su entrambi i lati (start + end).

v6.0:
  - Finestra 30 giorni, colori linee coerenti con emoji template.
  - Y-axis zoom bilanciato (12% sotto + 18% sopra).
"""

import io
import logging
import math

import matplotlib
matplotlib.use("Agg")
import matplotlib.colors as mcolors
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.collections import LineCollection
from scipy.interpolate import CubicSpline

log = logging.getLogger("radar_benzina")

# ── Costanti di stile ────────────────────────────────────────────────────────
_LABEL_GRAY                   = "#BCBCBF"
_PIVOT_COLOR                  = "#8E8E93"
_GIORNI_FINESTRA              = 30
_OVERLAP_THRESHOLD_DISPLAY_PT = 18.0
_FADE_FRAC                    = 0.15   # dissolvenza sul primo 15% della linea

# Colori linee — coerenti con emoji template (🟢 benzina, ⚫ gasolio)
_COLORE_BENZINA = "#1a7d34"
_COLORE_GASOLIO = "#1c1c1e"

# Pill prezzo OGGI (toni vivaci)
_PILL_BG_BENZINA = "#d4f0de"
_PILL_BG_GASOLIO = "#e2e2e8"

# Pill prezzo PARTENZA (toni spenti — "vecchio")
_PILL_OLD_BENZINA    = "#2d5a3a"   # verde scuro spento
_PILL_OLD_BG_BENZINA = "#c8e6d0"   # verde pallido
_PILL_OLD_GASOLIO    = "#5c4033"   # marrone scuro
_PILL_OLD_BG_GASOLIO = "#e8ddd4"   # beige/marrone pallido

# Colonne obbligatorie nel DataFrame in ingresso
_COLONNE_RICHIESTE = {"data", "benzina", "gasolio"}


def _tronca_1dec(val: float) -> str:
    """Prezzo troncato al primo decimale con tilde. Es: 1.745 → '1.7~'"""
    return f"{math.floor(round(val * 10, 6)) / 10:.1f}~"


def _tronca_2dec(val: float) -> str:
    """Prezzo troncato al secondo decimale. Es: 1.748 → '1.74'"""
    return f"{math.floor(round(val * 100, 6)) / 100:.2f}"


def crea_grafico_trend(df: pd.DataFrame, C: dict) -> io.BytesIO | None:
    """
    Genera un grafico Apple Card Style v6.1 per benzina e gasolio.

    Parametri
    ----------
    df : pd.DataFrame
        DataFrame con colonne "data" (datetime64), "benzina" (float64),
        "gasolio" (float64). Ordinato per data ascendente.

    C : dict
        Dizionario colori (compatibilità — colori linee sono costanti interne).

    Ritorna
    -------
    io.BytesIO | None
    """

    # ── 0. Validazione colonne ────────────────────────────────────────────────
    mancanti = _COLONNE_RICHIESTE - set(df.columns)
    if mancanti:
        raise ValueError(f"DataFrame mancante delle colonne obbligatorie: {mancanti}")

    # ── 1. Ordinamento e filtro ultimi 30 giorni ──────────────────────────────
    df = df.sort_values("data").reset_index(drop=True).copy()
    data_fine   = df["data"].max()
    data_inizio = data_fine - pd.Timedelta(days=_GIORNI_FINESTRA - 1)
    df = df[df["data"] >= data_inizio].reset_index(drop=True).copy()

    validi = df[df["benzina"].notna() | df["gasolio"].notna()]
    if len(validi) < 2:
        log.warning(
            "Grafico trend non generato: < 2 punti negli ultimi %d giorni (presenti: %d).",
            _GIORNI_FINESTRA, len(validi),
        )
        return None

    # ── 2. Maschere dati reali PRIMA dell'interpolazione ─────────────────────
    is_real_b = df["benzina"].notna()
    is_real_d = df["gasolio"].notna()

    # ── 3. Interpolazione lineare limitata ────────────────────────────────────
    interp_limit = min(2, max(len(df) - 1, 0))
    if interp_limit > 0:
        df["benzina"] = df["benzina"].interpolate(
            method="linear", limit=interp_limit, limit_area="inside"
        )
        df["gasolio"] = df["gasolio"].interpolate(
            method="linear", limit=interp_limit, limit_area="inside"
        )

    # ── 4. Indici estremi dati reali ──────────────────────────────────────────
    last_real_b  = df[is_real_b].index.max() if is_real_b.any() else None
    last_real_d  = df[is_real_d].index.max() if is_real_d.any() else None
    first_real_b = df[is_real_b].index.min() if is_real_b.any() else None
    first_real_d = df[is_real_d].index.min() if is_real_d.any() else None

    # ── 5. Cubic Spline smoothing su date reali ───────────────────────────────
    dates_mpl = mdates.date2num(df["data"].values)

    def _smooth(serie: pd.Series) -> tuple[np.ndarray, np.ndarray] | None:
        mask = serie.notna().to_numpy()
        if mask.sum() < 3:
            return None
        x_raw   = dates_mpl[mask].astype(float)
        y_raw   = serie.to_numpy()[mask].astype(float)
        cs      = CubicSpline(x_raw, y_raw, bc_type="not-a-knot")
        x_dense = np.linspace(x_raw.min(), x_raw.max(), num=len(x_raw) * 10)
        return x_dense, cs(x_dense)

    smooth_b = _smooth(df["benzina"])
    smooth_d = _smooth(df["gasolio"])

    # ── 6. Setup figura ───────────────────────────────────────────────────────
    fig, ax = plt.subplots(figsize=(6.5, 3.8))
    fig.patch.set_alpha(0.0)
    ax.set_facecolor("none")

    try:
        # ── 7. Zoom Y bilanciato ──────────────────────────────────────────
        y_min = y_max = None
        b_reali = df.loc[is_real_b, "benzina"]
        d_reali = df.loc[is_real_d, "gasolio"]

        if not b_reali.empty or not d_reali.empty:
            candidates = [s for s in (b_reali, d_reali) if not s.empty]
            y_min   = min(s.min() for s in candidates)
            y_max   = max(s.max() for s in candidates)
            y_range = max(y_max - y_min, 0.005)
            ax.set_ylim(y_min - y_range * 0.12, y_max + y_range * 0.18)

        # ── 8. Zoom X ─────────────────────────────────────────────────────
        x_min = df["data"].min()
        x_max = df["data"].max()
        ax.set_xlim(x_min, x_max + pd.Timedelta(days=0.5))

        # ── 9. Baseline ───────────────────────────────────────────────────
        if y_min is not None and y_max is not None:
            ax.axhline(
                y=(y_min + y_max) / 2,
                color=_PIVOT_COLOR, linewidth=0.7,
                linestyle="--", alpha=0.4, zorder=1,
            )

        # ── 10. Linee con dissolvenza ─────────────────────────────────────
        for colonna, smooth, z_main, colore in [
            ("benzina", smooth_b, 4, _COLORE_BENZINA),
            ("gasolio", smooth_d, 3, _COLORE_GASOLIO),
        ]:
            if df[colonna].notna().sum() < 2:
                continue

            if smooth is not None:
                x_dates_d, y_d = smooth
                n = len(x_dates_d)
                n_fade = int(n * _FADE_FRAC)

                # LineCollection con alpha gradient
                points   = np.array([x_dates_d, y_d]).T.reshape(-1, 1, 2)
                segments = np.concatenate([points[:-1], points[1:]], axis=1)
                base_rgb = mcolors.to_rgb(colore)
                alphas   = np.ones(n - 1)
                for i in range(min(n_fade, n - 1)):
                    alphas[i] = (i / n_fade) ** 1.5

                colors = [(base_rgb[0], base_rgb[1], base_rgb[2], a) for a in alphas]
                lc = LineCollection(
                    segments, colors=colors, linewidths=3.0,
                    capstyle="round", joinstyle="round", zorder=z_main,
                )
                ax.add_collection(lc)
            else:
                ax.plot(
                    df["data"], df[colonna],
                    color=colore, linewidth=3.0, alpha=0.8,
                    solid_capstyle="round", solid_joinstyle="round",
                    zorder=z_main,
                )

        # ── 11. End-dots ──────────────────────────────────────────────────
        for last_idx, colore, colonna in [
            (last_real_b, _COLORE_BENZINA, "benzina"),
            (last_real_d, _COLORE_GASOLIO, "gasolio"),
        ]:
            if last_idx is not None:
                ax.scatter(
                    df.loc[last_idx, "data"], df.loc[last_idx, colonna],
                    color=colore, s=130, zorder=6,
                    linewidths=1, edgecolors="white",
                )

        # ── 12. Pill prezzo OGGI (destra) ─────────────────────────────────
        price_b = df.loc[last_real_b, "benzina"] if last_real_b is not None else None
        price_d = df.loc[last_real_d, "gasolio"] if last_real_d is not None else None

        ypt_b = ypt_d = 0.0
        if price_b is not None and price_d is not None:
            # Usa la data più recente tra i due carburanti per il test overlap
            ref_idx = max(
                (i for i in [last_real_b, last_real_d] if i is not None),
                default=None,
            )
            if ref_idx is not None:
                x_num = mdates.date2num(df.loc[ref_idx, "data"])
                pts   = ax.transData.transform([(x_num, price_b), (x_num, price_d)])
                if abs(pts[0][1] - pts[1][1]) < _OVERLAP_THRESHOLD_DISPLAY_PT:
                    ypt_b, ypt_d = 3.0, -3.0

        for last_idx, colore, colonna, price_val, extra_pt, pill_bg in [
            (last_real_b, _COLORE_BENZINA, "benzina", price_b, ypt_b, _PILL_BG_BENZINA),
            (last_real_d, _COLORE_GASOLIO, "gasolio", price_d, ypt_d, _PILL_BG_GASOLIO),
        ]:
            if last_idx is None or price_val is None:
                continue
            ax.annotate(
                _tronca_1dec(price_val),
                xy=(df.loc[last_idx, "data"], df.loc[last_idx, colonna]),
                xytext=(0, 10.0 + extra_pt), textcoords="offset points",
                color=colore, fontsize=9, fontweight="bold",
                ha="center", va="bottom", zorder=7, clip_on=False,
                bbox=dict(
                    boxstyle="round,pad=0.3", facecolor=pill_bg,
                    edgecolor=colore, linewidth=0.8, alpha=0.95,
                ),
            )

        # ── 13. Pill prezzo PARTENZA (sinistra, toni spenti) ──────────────
        start_b = df.loc[first_real_b, "benzina"] if first_real_b is not None else None
        start_d = df.loc[first_real_d, "gasolio"] if first_real_d is not None else None

        spt_b = spt_d = 0.0
        if start_b is not None and start_d is not None:
            x_start = mdates.date2num(df.loc[0, "data"])
            pts_s   = ax.transData.transform([(x_start, start_b), (x_start, start_d)])
            if abs(pts_s[0][1] - pts_s[1][1]) < _OVERLAP_THRESHOLD_DISPLAY_PT:
                spt_b, spt_d = 3.0, -3.0

        for first_idx, col_old, bg_old, colonna, price_val, extra_pt in [
            (first_real_b, _PILL_OLD_BENZINA, _PILL_OLD_BG_BENZINA, "benzina", start_b, spt_b),
            (first_real_d, _PILL_OLD_GASOLIO, _PILL_OLD_BG_GASOLIO, "gasolio", start_d, spt_d),
        ]:
            if first_idx is None or price_val is None:
                continue
            ax.annotate(
                _tronca_2dec(price_val),
                xy=(df.loc[first_idx, "data"], df.loc[first_idx, colonna]),
                xytext=(-8, 10.0 + extra_pt), textcoords="offset points",
                color=col_old, fontsize=8, fontweight="bold",
                ha="center", va="bottom", zorder=7, clip_on=False,
                bbox=dict(
                    boxstyle="round,pad=0.25", facecolor=bg_old,
                    edgecolor=col_old, linewidth=0.7, alpha=0.85,
                ),
            )

        # ── 14. Pulizia assi ──────────────────────────────────────────────
        for spine in ax.spines.values():
            spine.set_visible(False)
        ax.set_yticks([])
        ax.set_xticks([])
        ax.yaxis.grid(False)
        ax.xaxis.grid(False)

        # ── 15. Label X ──────────────────────────────────────────────────
        last_real_dates = [
            df.loc[i, "data"] for i in [last_real_b, last_real_d] if i is not None
        ]
        data_oggi = max(last_real_dates) if last_real_dates else x_max

        label_x_kw = dict(
            transform=ax.get_xaxis_transform(),
            va="top", fontsize=9, color=_LABEL_GRAY, clip_on=False,
        )
        ax.text(x_min,     -0.07, "30 gg fa", ha="left",  **label_x_kw)
        ax.text(data_oggi, -0.07, "Oggi",     ha="right", **label_x_kw)

        # ── 16. Label Y ──────────────────────────────────────────────────
        ax.text(
            -0.03, 1.0, "PREZZI", transform=ax.transAxes,
            ha="right", va="top", fontsize=7, color=_LABEL_GRAY,
            rotation=90, clip_on=False,
        )

        # ── 17. Salvataggio ───────────────────────────────────────────────
        fig.tight_layout(pad=0.4)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=150, bbox_inches="tight", transparent=True)
        buf.seek(0)

        log.info(
            "Grafico Apple Card Style v6.1 generato in memoria "
            "(%d punti, ultimi %d giorni, dpi=150).",
            len(validi), _GIORNI_FINESTRA,
        )
        return buf

    finally:
        plt.close(fig)
