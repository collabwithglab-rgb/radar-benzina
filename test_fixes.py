"""
Test unitari e di regressione della pipeline.

Eseguire con:
    python test_fixes.py

Verifica:
  1. _statistica_robusta restituisce SEMPRE la mediana (Fix 4)
  2. Medie nazionali calcolate pre-filtro Sicilia (Fix 2)
  3. Storico stazioni traccia TUTTE le stazioni nei comuni zona (Fix 3)
  4. Badge NON VERIFICATO separato da INCERTO nel template (Fix 1)
  5. Nessun codice di invio email residuo e link disiscrizione risolto (v1.0.0)
"""

import io
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd

# ── Fix import path ──
sys.path.insert(0, str(Path(__file__).parent))

from core.config import TIMEZONE, carica_config, get_config
from core.report import _statistica_robusta
from core.processor import processa_dati, _check_consistenza_temporale
from core.utils import fmt_media, fsync_rename
from core.downloader import _parse_csv_mimit, _testo_da_cache_o_rete
from output.sender import _safe_float, _atomic_json_write, genera_html, salva_index_html


class TestFix4_MetricaCoerente(unittest.TestCase):
    """Fix 4: _statistica_robusta deve restituire SEMPRE la mediana."""

    def test_mediana_su_iqr_basso(self):
        """IQR ≤ 0.30 → mediana (comportamento invariato)."""
        serie = pd.Series([1.60, 1.61, 1.62, 1.63, 1.64])
        risultato = _statistica_robusta(serie, "test_basso")
        self.assertAlmostEqual(risultato, serie.median(), places=6)

    def test_mediana_su_iqr_alto(self):
        """IQR > 0.30 → deve restituire mediana, NON trimmed mean."""
        # Serie con IQR > 0.30 (prima restituiva trimmed mean)
        serie = pd.Series([1.20, 1.30, 1.60, 1.62, 1.65, 2.00, 2.30])
        risultato = _statistica_robusta(serie, "test_alto")
        self.assertAlmostEqual(risultato, serie.median(), places=6,
                               msg="Con IQR > 0.30 deve restituire mediana, non trimmed mean")

    def test_serie_vuota(self):
        risultato = _statistica_robusta(pd.Series(dtype=float), "test_vuota")
        self.assertTrue(math.isnan(risultato))

    def test_serie_singola(self):
        risultato = _statistica_robusta(pd.Series([1.55]), "test_singola")
        self.assertAlmostEqual(risultato, 1.55)

    def test_coerenza_temporale(self):
        """Stessa serie, stessa metrica — la serie storica non salta."""
        s1 = pd.Series([1.50, 1.55, 1.60, 1.65, 1.70])  # IQR basso
        s2 = pd.Series([1.20, 1.55, 1.60, 1.65, 2.30])  # IQR alto
        r1 = _statistica_robusta(s1, "giorno1")
        r2 = _statistica_robusta(s2, "giorno2")
        self.assertAlmostEqual(r1, s1.median())
        self.assertAlmostEqual(r2, s2.median())


class TestFix2_MedieNazionali(unittest.TestCase):
    """Fix 2: medie nazionali calcolate su dati pre-filtro Sicilia."""

    def setUp(self):
        carica_config()
        self._tmpdir = tempfile.TemporaryDirectory()
        tmp_dir = Path(self._tmpdir.name)
        self._p_iqr = patch("core.processor.STORICO_IQR_FILE", tmp_dir / "storico_iqr.json")
        self._p_staz = patch("core.processor.STORICO_STAZIONI_FILE", tmp_dir / "storico_stazioni.json")
        self._p_quar = patch("core.processor._QUARANTENA_TEMPORALE_FILE", tmp_dir / "quarantena.jsonl")
        self._p_iqr.start()
        self._p_staz.start()
        self._p_quar.start()

    def tearDown(self):
        self._p_quar.stop()
        self._p_staz.stop()
        self._p_iqr.stop()
        self._tmpdir.cleanup()

    def _crea_df_prezzi(self, n_italia=3000, n_sicilia=500):
        """Crea DataFrame di test con stazioni Italia + Sicilia.
        n_italia e n_sicilia devono superare MIN_RIGHE_DATASET (5000 totale)
        e MIN_RIGHE_SICILIA (300) per non far scattare i paracadute.
        """
        dt_fresca = (pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=1)).strftime("%d/%m/%Y %H:%M:%S")
        rows = []
        for i in range(n_italia):
            # Stazioni nord Italia (fuori bounding box Sicilia)
            rows.append({
                "idimpianto": str(10000 + i),
                "prezzo": f"{1.70 + i * 0.0001:.4f}",
                "desccarburante": "Benzina",
                "isself": "1",
                "dtcomu": dt_fresca,
            })
        for i in range(n_sicilia):
            # Stazioni Sicilia (dentro bounding box)
            rows.append({
                "idimpianto": str(20000 + i),
                "prezzo": f"{1.55 + i * 0.0001:.4f}",
                "desccarburante": "Benzina",
                "isself": "1",
                "dtcomu": dt_fresca,
            })
        return pd.DataFrame(rows)

    def _crea_df_impianti(self, n_italia=3000, n_sicilia=500):
        rows = []
        for i in range(n_italia):
            rows.append({
                "idimpianto": str(10000 + i),
                "latitudine": "45.0",
                "longitudine": "11.0",
                "provincia": "MI",
                "comune": "Milano",
                "indirizzo": f"Via Test {i}",
                "bandiera": "TestBrand",
            })
        for i in range(n_sicilia):
            rows.append({
                "idimpianto": str(20000 + i),
                "latitudine": "37.5",
                "longitudine": "15.0",
                "provincia": "CT",
                "comune": "Catania",
                "indirizzo": f"Via Etna {i}",
                "bandiera": "TestBrand",
            })
        return pd.DataFrame(rows)

    def test_medie_nazionali_includono_tutta_italia(self):
        """Le medie nazionali devono riflettere TUTTA Italia, non solo Sicilia."""
        df_p = self._crea_df_prezzi(n_italia=3000, n_sicilia=500)
        df_i = self._crea_df_impianti(n_italia=3000, n_sicilia=500)

        # Aggiungiamo anche gasolio per completezza
        df_p_gasolio = df_p.copy()
        df_p_gasolio["desccarburante"] = "Gasolio"
        df_p_gasolio["prezzo"] = df_p_gasolio["prezzo"].astype(float).apply(
            lambda x: f"{x - 0.05:.3f}"
        )
        df_p = pd.concat([df_p, df_p_gasolio], ignore_index=True)

        df, col_self, medie_naz = processa_dati(df_p, df_i)

        # La media nazionale benzina deve essere più alta della media Sicilia
        # perché le stazioni nord hanno prezzi più alti (1.70+) vs Sicilia (1.55+)
        media_naz_b = medie_naz.get("benzina")
        self.assertIsNotNone(media_naz_b)
        self.assertFalse(math.isnan(media_naz_b),
                         "Media nazionale benzina non deve essere NaN")

        # Il df restituito deve contenere SOLO Sicilia
        self.assertTrue(
            all(df["provincia"].isin(get_config().province_sicilia)),
            "Il DataFrame restituito deve contenere solo stazioni Sicilia"
        )

        # La media nazionale deve essere diversa dalla mediana del df (solo Sicilia)
        mediana_sicilia = df[
            df["desccarburante"].str.contains("Benzina", case=False)
        ]["prezzo"].median()
        self.assertNotAlmostEqual(
            media_naz_b, mediana_sicilia, places=2,
            msg="Media nazionale e mediana Sicilia devono essere diverse"
        )

    def test_medie_nazionali_nel_dict(self):
        """processa_dati deve restituire un dict con chiavi benzina e gasolio."""
        # Usa gli stessi numeri del test completo (devono superare MIN_RIGHE_DATASET=5000)
        df_p = self._crea_df_prezzi(n_italia=3000, n_sicilia=500)
        df_i = self._crea_df_impianti(n_italia=3000, n_sicilia=500)
        # Aggiunge gasolio per raggiungere i 5000+
        df_p_g = df_p.copy()
        df_p_g["desccarburante"] = "Gasolio"
        df_p_g["prezzo"] = df_p_g["prezzo"].astype(float).apply(lambda x: f"{x - 0.05:.4f}")
        df_p = pd.concat([df_p, df_p_g], ignore_index=True)
        _, _, medie_naz = processa_dati(df_p, df_i)
        self.assertIn("benzina", medie_naz)
        self.assertIn("gasolio", medie_naz)


class TestFix3_AffidabilitaCompleta(unittest.TestCase):
    """Fix 3: storico stazioni traccia TUTTE le stazioni nelle zone."""

    def setUp(self):
        carica_config()

    def test_traccia_stazioni_non_top3(self):
        """Stazioni con prezzi medi devono essere tracciate."""
        from output.sender import aggiorna_storico_stazioni
        from core.utils import normalizza_comune

        cfg = get_config()
        # Crea un df finto con stazioni a Catania (zona di interesse)
        rows = []
        for i in range(20):
            rows.append({
                "idimpianto": str(50000 + i),
                "prezzo": 1.65 + i * 0.01,  # prezzi da 1.65 a 1.84
                "desccarburante": "Benzina",
                "incerto": False,
                "comune_norm": normalizza_comune("Catania"),
                "provincia": "CT",
            })
        df = pd.DataFrame(rows)

        # Report con solo top3 (le prime 3 stazioni)
        report = {
            "top3_b": [rows[0], rows[1], rows[2]],
            "top3_d": [],
            "zone": [{
                "nome": "Catania",
                "benzina": [rows[0], rows[1], rows[2]],
                "gasolio": [],
            }],
        }

        # Usa una directory temporanea per evitare conflitti fsync_rename su Windows
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir) / "storico_stazioni_test.json"

            with patch("output.sender.STORICO_STAZIONI_FILE", tmp_path):
                aggiorna_storico_stazioni(report, df)

            storico = json.loads(tmp_path.read_text(encoding="utf-8"))
            oggi = pd.Timestamp.now(tz=TIMEZONE).date().isoformat()
            stazioni_oggi = storico.get(oggi, {})

            # Deve contenere TUTTE e 20 le stazioni, non solo le 3 del report
            chiavi_b = [k for k in stazioni_oggi if k.endswith("_B")]
            self.assertGreaterEqual(
                len(chiavi_b), 20,
                f"Devono esserci tutte le 20 stazioni di Catania, trovate {len(chiavi_b)}"
            )


class TestFix1_BadgeSeparati(unittest.TestCase):
    """Fix 1: il template usa badge diversi per OSM vs outlier prezzo."""

    def test_template_ha_classe_bnv(self):
        """Il template deve contenere la classe .bnv per NON VERIFICATO."""
        template = Path("template.html").read_text(encoding="utf-8")
        self.assertIn(".bnv", template,
                       "La classe CSS .bnv (NON VERIFICATO) deve esistere nel template")

    def _idx_radar_locale(self, template: str) -> int:
        idx = template.find("&#129517; Radar Locale")
        return idx if idx != -1 else template.rfind("Radar Locale")

    def test_template_non_ha_incerto_per_osm(self):
        """Nel blocco top3, osm_ok=false NON deve mostrare 'INCERTO'."""
        template = Path("template.html").read_text(encoding="utf-8")
        # Trova la sezione top3 (tra "Top 3 Sicilia" e l'header reale "Radar Locale")
        idx_top3 = template.find("Top 3 Sicilia")
        idx_locale = self._idx_radar_locale(template)
        self.assertGreater(idx_locale, idx_top3)
        sezione_top3 = template[idx_top3:idx_locale]

        # Nella sezione top3, osm_ok false deve mostrare NON VERIFICATO, non INCERTO
        self.assertIn("NON VERIFICATO", sezione_top3,
                       "Top3 deve usare 'NON VERIFICATO' per osm_ok=false")
        self.assertNotIn('>INCERTO<', sezione_top3,
                         "Top3 NON deve usare 'INCERTO' (riservato a outlier prezzo nelle zone)")

    def test_zone_usano_incerto_per_prezzo(self):
        """Le zone locali devono usare 'INCERTO' per r.incerto (outlier prezzo)."""
        template = Path("template.html").read_text(encoding="utf-8")
        idx_locale = self._idx_radar_locale(template)
        sezione_zone = template[idx_locale:]
        self.assertIn("INCERTO", sezione_zone,
                       "Le zone devono usare 'INCERTO' per outlier di prezzo")

    def test_classi_css_separate(self):
        """Le classi .bi (INCERTO) e .bnv (NON VERIFICATO) devono essere distinte."""
        template = Path("template.html").read_text(encoding="utf-8")
        self.assertIn(".bi ", template)
        self.assertIn(".bnv", template)
        self.assertIn(".pnv", template)
        self.assertIn(".hnv", template)

    def test_template_medie_nazionali(self):
        """Il template deve contenere i placeholder per medie nazionali e Sicilia."""
        template = Path("template.html").read_text(encoding="utf-8")
        self.assertIn("media_naz_b", template,
                       "Template deve usare media_naz_b per le medie nazionali")
        self.assertIn("media_naz_d", template)
        self.assertIn("Sicilia", template,
                       "Template deve mostrare il confronto con le medie Sicilia")
        self.assertIn("media_b", template)
        self.assertIn("media_d", template)


class TestP1_1_ConsistenzaTemporale14gg(unittest.TestCase):
    """P1.1: finestra 14 giorni puliti < oggi in _check_consistenza_temporale."""

    def test_finestra_14gg_ignora_vecchi_e_incerti_e_oggi(self):
        carica_config()
        oggi_ts = pd.Timestamp.now(tz=TIMEZONE).normalize()
        oggi_iso = oggi_ts.date().isoformat()
        storico = {}
        # 60 giorni vecchi (oltre le ultime 14 date) a 1.80
        for d in range(15, 75):
            dt = (oggi_ts - pd.Timedelta(days=d)).date().isoformat()
            storico[dt] = {"999_G": {"p": 1.80, "i": False}}
        # 5 giorni recenti puliti a 2.25
        for d in range(1, 6):
            dt = (oggi_ts - pd.Timedelta(days=d)).date().isoformat()
            storico[dt] = {"999_G": {"p": 2.25, "i": False}}
        # Record incerti nei giorni 6..14 a 1.20 (devono essere ignorati)
        for d in range(6, 15):
            dt = (oggi_ts - pd.Timedelta(days=d)).date().isoformat()
            storico[dt] = {"999_G": {"p": 1.20, "i": True}}
        # Record di oggi (deve essere escluso per idempotenza)
        storico[oggi_iso] = {"999_G": {"p": 1.30, "i": False}}

        df = pd.DataFrame([{
            "idimpianto": "999",
            "desccarburante": "Gasolio",
            "prezzo": 2.26,
            "comune": "CATANIA",
            "incerto": False,
        }])

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir) / "storico_stazioni.json"
            tmp_path.write_text(json.dumps(storico), encoding="utf-8")
            with patch("core.processor.STORICO_STAZIONI_FILE", tmp_path), \
                 patch("core.processor._QUARANTENA_TEMPORALE_FILE", Path(tmpdir) / "q.jsonl"):
                out = _check_consistenza_temporale(df)
        self.assertFalse(bool(out.loc[0, "incerto"]),
                         "Prezzo coerente con ultimi 14gg puliti non deve diventare INCERTO")


class TestP1_2_VariantiCarburanteIQR(unittest.TestCase):
    """P1.2: filtro premium esteso, dedup per famiglia e IQR per famiglia."""

    def setUp(self):
        carica_config()
        self._tmpdir = tempfile.TemporaryDirectory()
        tmp_dir = Path(self._tmpdir.name)
        self._p_iqr = patch("core.processor.STORICO_IQR_FILE", tmp_dir / "storico_iqr.json")
        self._p_staz = patch("core.processor.STORICO_STAZIONI_FILE", tmp_dir / "storico_stazioni.json")
        self._p_quar = patch("core.processor._QUARANTENA_TEMPORALE_FILE", tmp_dir / "quarantena.jsonl")
        self._p_iqr.start()
        self._p_staz.start()
        self._p_quar.start()

    def tearDown(self):
        self._p_quar.stop()
        self._p_staz.stop()
        self._p_iqr.stop()
        self._tmpdir.cleanup()

    def test_premium_filtrati_dedup_famiglia_e_iqr_unificato(self):
        dt_fresca = (pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=1)).strftime("%d/%m/%Y %H:%M:%S")
        dt_vecchia = (pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=2)).strftime("%d/%m/%Y %H:%M:%S")
        rows_p, rows_i = [], []
        # 5000 righe base Italia per passare MIN_RIGHE_DATASET
        for i in range(5000):
            rows_p.append({
                "idimpianto": str(10000 + i),
                "prezzo": "1.900",
                "desccarburante": "Gasolio",
                "isself": "1",
                "dtcomu": dt_fresca,
            })
            rows_i.append({
                "idimpianto": str(10000 + i),
                "latitudine": "45.0",
                "longitudine": "11.0",
                "provincia": "MI",
                "comune": "Milano",
                "indirizzo": f"Via MI {i}",
                "bandiera": "Test",
            })
        # 320 righe Sicilia normali in CT intorno a 1.90
        for i in range(320):
            rows_p.append({
                "idimpianto": str(30000 + i),
                "prezzo": f"{1.88 + (i % 5) * 0.01:.3f}",
                "desccarburante": "Gasolio",
                "isself": "1",
                "dtcomu": dt_fresca,
            })
            rows_i.append({
                "idimpianto": str(30000 + i),
                "latitudine": "37.5",
                "longitudine": "15.0",
                "provincia": "CT",
                "comune": "Catania",
                "indirizzo": f"Via CT {i}",
                "bandiera": "Test",
            })
        # Stazione con variante rara "Gasolio XYZ" outlier basso (1.35) + seconda riga duplicata Gasolio
        rows_p.extend([
            {"idimpianto": "40001", "prezzo": "1.350", "desccarburante": "Gasolio XYZ", "isself": "1", "dtcomu": dt_fresca},
            {"idimpianto": "40001", "prezzo": "1.890", "desccarburante": "Gasolio", "isself": "1", "dtcomu": dt_vecchia},
            {"idimpianto": "40002", "prezzo": "2.100", "desccarburante": "Gasolio Ecoplus", "isself": "1", "dtcomu": dt_fresca},
            {"idimpianto": "40003", "prezzo": "2.100", "desccarburante": "HVO Gasolio", "isself": "1", "dtcomu": dt_fresca},
        ])
        for iid in ("40001", "40002", "40003"):
            rows_i.append({
                "idimpianto": iid, "latitudine": "37.5", "longitudine": "15.0",
                "provincia": "CT", "comune": "Catania", "indirizzo": "Via Etnea", "bandiera": "Test",
            })

        df, _, _ = processa_dati(pd.DataFrame(rows_p), pd.DataFrame(rows_i))
        # Ecoplus e HVO devono essere filtrati in step 6
        self.assertFalse(df["idimpianto"].isin(["40002", "40003"]).any())
        # 40001 deve apparire 1 sola volta (dedup per famiglia) ed essere marcato incerto da IQR
        sub_40001 = df[df["idimpianto"] == "40001"]
        self.assertEqual(len(sub_40001), 1)
        self.assertTrue(bool(sub_40001.iloc[0]["incerto"]),
                        "Variante rara Gasolio XYZ non deve bypassare l'IQR provinciale")


class TestP1_3_EncodingUTF8Mojibake(unittest.TestCase):
    """P1.3: decodifica UTF-8 con fallback latin1."""

    def test_cache_utf8_e_fallback_latin1(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cache_dir = Path(tmpdir)
            p_utf8 = cache_dir / "utf8.csv"
            p_lat1 = cache_dir / "lat1.csv"
            p_utf8.write_bytes("PATERNÒ;CEFALÙ\n".encode("utf-8"))
            p_lat1.write_bytes("PATERNÒ;CEFALÙ\n".encode("latin1"))

            with patch("core.downloader._nome_cache", return_value=p_utf8), \
                 patch("core.downloader._cache_valida", return_value=True):
                self.assertEqual(_testo_da_cache_o_rete("http://x"), "PATERNÒ;CEFALÙ\n")

            with patch("core.downloader._nome_cache", return_value=p_lat1), \
                 patch("core.downloader._cache_valida", return_value=True):
                self.assertEqual(_testo_da_cache_o_rete("http://y"), "PATERNÒ;CEFALÙ\n")


class TestP1_4_JsonNoNanInf(unittest.TestCase):
    """P1.4: protezione NaN/Infinity in JSON e utility."""

    def test_safe_float_fmt_media_e_allow_nan_false(self):
        self.assertIsNone(_safe_float(float("inf")))
        self.assertIsNone(_safe_float(float("-inf")))
        self.assertIsNone(_safe_float(float("nan")))
        self.assertEqual(fmt_media(float("inf")), "N/D")
        self.assertEqual(fmt_media(float("nan")), "N/D")
        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "out.json"
            with self.assertRaises(ValueError):
                _atomic_json_write(dest, {"val": float("inf")})


class TestP1_5_ConfiniSicilia(unittest.TestCase):
    """P1.5: esclusione RC e inclusione isole minori siciliane."""

    def setUp(self):
        carica_config()
        self._tmpdir = tempfile.TemporaryDirectory()
        tmp_dir = Path(self._tmpdir.name)
        self._p_iqr = patch("core.processor.STORICO_IQR_FILE", tmp_dir / "storico_iqr.json")
        self._p_staz = patch("core.processor.STORICO_STAZIONI_FILE", tmp_dir / "storico_stazioni.json")
        self._p_quar = patch("core.processor._QUARANTENA_TEMPORALE_FILE", tmp_dir / "quarantena.jsonl")
        self._p_iqr.start()
        self._p_staz.start()
        self._p_quar.start()

    def tearDown(self):
        self._p_quar.stop()
        self._p_staz.stop()
        self._p_iqr.stop()
        self._tmpdir.cleanup()

    def test_esclude_rc_include_lampedusa_pantelleria(self):
        dt_fresca = (pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=1)).strftime("%d/%m/%Y %H:%M:%S")
        rows_p, rows_i = [], []
        for i in range(5000):
            rows_p.append({"idimpianto": str(10000 + i), "prezzo": "1.80", "desccarburante": "Benzina", "isself": "1", "dtcomu": dt_fresca})
            rows_i.append({"idimpianto": str(10000 + i), "latitudine": "45.0", "longitudine": "11.0", "provincia": "MI", "comune": "Milano", "indirizzo": "Via X", "bandiera": "T"})
        for i in range(320):
            rows_p.append({"idimpianto": str(20000 + i), "prezzo": "1.80", "desccarburante": "Benzina", "isself": "1", "dtcomu": dt_fresca})
            rows_i.append({"idimpianto": str(20000 + i), "latitudine": "37.5", "longitudine": "15.0", "provincia": "CT", "comune": "Catania", "indirizzo": "Via Y", "bandiera": "T"})
        # RC nello Stretto (dentro vecchio box), Lampedusa AG, Pantelleria TP
        specials = [
            ("90001", "38.11", "15.65", "RC", "Reggio Calabria"),
            ("90002", "35.50", "12.60", "AG", "Lampedusa e Linosa"),
            ("90003", "36.78", "11.99", "TP", "Pantelleria"),
        ]
        for iid, lat, lon, prov, com in specials:
            rows_p.append({"idimpianto": iid, "prezzo": "1.95", "desccarburante": "Benzina", "isself": "1", "dtcomu": dt_fresca})
            rows_i.append({"idimpianto": iid, "latitudine": lat, "longitudine": lon, "provincia": prov, "comune": com, "indirizzo": "Via Isola", "bandiera": "T"})

        df, _, _ = processa_dati(pd.DataFrame(rows_p), pd.DataFrame(rows_i))
        ids = set(df["idimpianto"].tolist())
        self.assertNotIn("90001", ids, "Reggio Calabria (RC) deve essere esclusa")
        self.assertIn("90002", ids, "Lampedusa (AG) deve essere inclusa")
        self.assertIn("90003", ids, "Pantelleria (TP) deve essere inclusa")


class TestP1_6_FsyncRenameOverwrite(unittest.TestCase):
    """P1.6: fsync_rename deve sovrascrivere file esistenti anche su Windows."""

    def test_overwrite_su_destinazione_esistente(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            d = Path(tmpdir)
            dest = d / "target.txt"
            tmp = d / "target.tmp"
            dest.write_text("vecchio", encoding="utf-8")
            tmp.write_text("nuovo", encoding="utf-8")
            fsync_rename(tmp, dest)
            self.assertEqual(dest.read_text(encoding="utf-8"), "nuovo")
            self.assertFalse(tmp.exists())


class TestParserAnagrafica(unittest.TestCase):
    """Bug reale (dicembre 2026): 32 distributori siciliani spariti dal sito."""

    HEADER = (
        "Estrazione del 2026-12-23\n"
        "idImpianto|Gestore|Bandiera|Tipo Impianto|Nome Impianto|Indirizzo|"
        "Comune|Provincia|Latitudine|Longitudine\n"
    )

    def test_virgoletta_non_chiusa_non_mangia_le_righe(self):
        testo = self.HEADER + (
            '1|"MEGA SERVICE SAS|Q8|Stradale|A|VIA 1|CAMPOBELLO DI LICATA|AG|37.25|13.91\n'
            "2|ROSSI|Q8|Stradale|B|VIA 2|FAVARA|AG|37.31|13.66\n"
            "3|BIANCHI|Esso|Stradale|C|VIA 3|CANICATTÌ|AG|37.35|13.84\n"
            '4|"VERDI|Esso|Stradale|D|VIA 4|PALERMO|PA|38.13|13.36\n'
        )
        df = _parse_csv_mimit(testo)
        self.assertEqual(df["idimpianto"].tolist(), ["1", "2", "3", "4"])
        self.assertEqual(df["comune"].tolist()[1:3], ["FAVARA", "CANICATTÌ"])

    def test_separatore_nel_nome_impianto(self):
        testo = self.HEADER + (
            "9|VENTURA|Pompe Bianche|Stradale|VENTURA CARBURANTI | gestori.example|"
            "SS 115|GELA|CL|37.12|14.13\n"
            "10|ROSSI|Q8|Stradale|B|VIA 2|FAVARA|AG|37.31|13.66\n"
        )
        df = _parse_csv_mimit(testo)
        self.assertEqual(df["idimpianto"].tolist(), ["9", "10"])
        riga = df.iloc[0]
        self.assertEqual((riga["indirizzo"], riga["comune"], riga["provincia"], riga["latitudine"]),
                         ("SS 115", "GELA", "CL", "37.12"))

    def test_virgolette_esterne_rimosse(self):
        testo = self.HEADER + '5|"DS ""X"" SAS"|Q8|Stradale|E|"VIA 5"|ENNA|EN|37.5|14.2\n'
        riga = _parse_csv_mimit(testo).iloc[0]
        self.assertEqual((riga["gestore"], riga["indirizzo"]), ('DS "X" SAS', "VIA 5"))


class TestCarburantiStandard(unittest.TestCase):
    """Solo "Benzina" e "Gasolio" entrano nelle medie, anche nazionali."""

    def test_speciali_esclusi_dalla_media_nazionale(self):
        carica_config()
        oggi = pd.Timestamp.now(tz=TIMEZONE).strftime("%d/%m/%Y %H:%M:%S")
        n = 3000
        ids = [str(i) for i in range(1, n + 1)]
        ieri = (pd.Timestamp.now(tz=TIMEZONE) - pd.Timedelta(days=1)).strftime("%d/%m/%Y %H:%M:%S")
        def righe(nome, prezzo, quali):
            # I prodotti speciali sono comunicati dopo: senza filtro vincerebbero la dedup
            standard = nome in ("Benzina", "Gasolio")
            return pd.DataFrame({"idimpianto": quali, "desccarburante": nome, "prezzo": prezzo,
                                 "isself": "1", "dtcomu": ieri if standard else oggi})
        prezzi = pd.concat([
            righe("Benzina", "1.800", ids), righe("Gasolio", "1.900", ids),
            righe("Benzina WR 100", "2.300", ids[:1600]), righe("Gasolio Gelo", "2.400", ids[:1600]),
        ], ignore_index=True)
        impianti = pd.DataFrame({
            "idimpianto": ids, "bandiera": "Q8", "indirizzo": "VIA 1", "comune": "CATANIA",
            "provincia": "CT", "latitudine": "37.5", "longitudine": "15.0",
        })
        with tempfile.TemporaryDirectory() as tmp, \
             patch("core.processor.STORICO_IQR_FILE", Path(tmp) / "iqr.json"), \
             patch("core.processor.STORICO_STAZIONI_FILE", Path(tmp) / "st.json"):
            df, _, naz = processa_dati(prezzi, impianti)
        self.assertEqual(set(df["desccarburante"]), {"Benzina", "Gasolio"})
        self.assertEqual(len(df), 2 * n)
        self.assertAlmostEqual(naz["benzina"], 1.8)


class TestSenzaEmail(unittest.TestCase):
    """v1.0.0: niente invio email, il vecchio link di disiscrizione è risolto."""

    def test_nessun_residuo_smtp(self):
        root = Path(__file__).parent
        for nome in ("main.py", "output/sender.py"):
            codice = (root / nome).read_text(encoding="utf-8")
            for residuo in ("smtplib", "invia_email", "HMAC_SECRET", "PASSWORD_APP"):
                self.assertNotIn(residuo, codice, f"{residuo} ancora presente in {nome}")

    def test_index_html_senza_placeholder(self):
        """Render reale di template.html: il placeholder diventa il link all'articolo."""
        report = {
            "orario": "01/01/2026 08:30", "col_self": "isself",
            "media_b": 1.70, "media_d": 1.60, "top3_b": [], "top3_d": [], "zone": [],
        }
        html = genera_html(report)
        self.assertIn("__UNSUB_URL__", html)
        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "index.html"
            with patch("output.sender.INDEX_HTML_FILE", dest):
                salva_index_html(html, io.BytesIO(b"png"))
            salvato = dest.read_text(encoding="utf-8")
        self.assertNotIn("__UNSUB_URL__", salvato)
        self.assertNotIn("cid:grafico_trend", salvato)
        self.assertIn("https://radar-benzina.vercel.app/articoli/addio-newsletter.html", salvato)


class TestTestiAllineatiAlCodice(unittest.TestCase):
    """I numeri spiegati sul sito devono essere quelli usati davvero dalla pipeline."""

    def setUp(self):
        radice = Path(__file__).parent
        self.home = (radice / "scripts/_templates/index.html.j2").read_text(encoding="utf-8")
        self.config = json.loads((radice / "config.json").read_text(encoding="utf-8"))

    @staticmethod
    def _it(n, decimali=2):
        return f"{n:.{decimali}f}".replace(".", ",")

    def test_fascia_di_prezzo(self):
        for vmin, vmax in self.config["range_prezzi"].values():
            self.assertIn(f"tra {self._it(vmin)} e {self._it(vmax)} euro/L", self.home)
            self.assertRegex(self.home, rf"{self._it(vmin)}(&ndash;|–){self._it(vmax)}")

    def test_soglie(self):
        from core import config as c
        self.assertIn(f"da più di {c.STALE_DAYS} giorni", self.home)
        self.assertIn(f"Cache locale {c.CACHE_SCADENZA_ORE}h", self.home)
        self.assertIn(f"{c.OSM_RAGGIO_M} metri", self.home)
        self.assertIn(f"IQR rolling {c.STORICO_IQR_GIORNI} giorni", self.home)
        self.assertIn(f"Fino a {c.RETRY_MAX_TENTATIVI} tentativi", self.home)

    def test_confini_sicilia(self):
        from core import config as c
        (la1, la2), (lo1, lo2) = c.SICILIA_LAT, c.SICILIA_LON
        self.assertIn(f"lat {self._it(la1, 1)}–{self._it(la2, 1)}, lon {self._it(lo1, 1)}–{self._it(lo2, 1)}", self.home)


class TestServeAggiornare(unittest.TestCase):
    """Gli avvii ripetuti del workflow: aggiornare una volta, senza perdere giornate."""

    def _serve(self, online, prezzi, aggiornato, ora):
        from datetime import date, datetime
        from scripts.serve_aggiornare import serve
        d = lambda g: date(2026, 12, g) if g else None
        return serve(d(online), d(prezzi), d(aggiornato), datetime(2026, 12, 24, ora, 7, tzinfo=TIMEZONE))

    def test_file_nuovo(self):
        self.assertTrue(self._serve(23, 22, 23, 9))

    def test_gia_aggiornato(self):
        self.assertFalse(self._serve(23, 23, 24, 10))
        self.assertFalse(self._serve(23, 23, 24, 15))

    def test_ministero_in_ritardo(self):
        self.assertFalse(self._serve(22, 22, 23, 9))   # si riprova più tardi
        self.assertTrue(self._serve(22, 22, 23, 13))   # si esegue: compare l'avviso

    def test_costanti_uguali_a_config(self):
        from core import config
        from scripts import serve_aggiornare as s
        self.assertEqual((s.URL_PREZZI, str(s.TIMEZONE)), (config.URL_PREZZI, str(config.TIMEZONE)))

    def test_nel_dubbio_si_esegue(self):
        self.assertTrue(self._serve(None, 23, 24, 10))
        self.assertTrue(self._serve(23, None, None, 10))


class TestAggiornamentiPWA(unittest.TestCase):
    """v1.0.1: version.json, Service Worker, header Vercel e Area Personale allineati."""

    def test_version_json_allineato(self):
        import json
        from core import config
        v_path = Path("public/version.json")
        self.assertTrue(v_path.exists(), "public/version.json mancante")
        data = json.loads(v_path.read_text(encoding="utf-8"))
        patches = json.loads(Path("blog/patches.json").read_text(encoding="utf-8"))
        self.assertEqual(data["version"], config.VERSIONE)
        self.assertEqual(data["version"], patches[0]["version"])
        self.assertTrue(data.get("build"))

    def test_service_worker_skip_waiting_controllato(self):
        import re
        from core import config
        sw = Path("public/sw.js").read_text(encoding="utf-8")
        self.assertIn(f"const CACHE_NAME = 'rb-cache-{config.VERSIONE}-", sw)
        self.assertIn("SKIP_WAITING", sw)
        self.assertIn("/version.json", sw)
        m_install = re.search(r"addEventListener\('install'[\s\S]*?\}\);", sw)
        self.assertIsNotNone(m_install)
        self.assertNotIn("skipWaiting()", m_install.group(0))

    def test_vercel_headers_sw_e_version(self):
        import json
        vj = json.loads(Path("vercel.json").read_text(encoding="utf-8"))
        by_src = {h["source"]: dict((x["key"], x["value"]) for x in h["headers"]) for h in vj.get("headers", [])}
        self.assertIn("/sw.js", by_src)
        self.assertIn("must-revalidate", by_src["/sw.js"].get("Cache-Control", ""))
        self.assertIn("/version.json", by_src)
        self.assertIn("must-revalidate", by_src["/version.json"].get("Cache-Control", ""))

    def test_area_personale_e_base_html(self):
        ap = Path("public/accessibilita.html").read_text(encoding="utf-8")
        self.assertIn("apCheckUpdate", ap)
        self.assertIn("apClearCache", ap)
        self.assertIn("data-app-version", ap)
        self.assertIn("app-update.js", ap)
        self.assertIn("pwa-update.css", ap)


if __name__ == "__main__":
    unittest.main(verbosity=2)
