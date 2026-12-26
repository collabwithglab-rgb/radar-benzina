# Radar Benzina — Changelog

## v1.0.1 — Aggiornamenti in-app e controllo versione (2026-12-26)

### App (PWA) e aggiornamenti
- Avviso automatico con finestra delle novità nello stile di Radar Benzina **solo** per chi apre l'app installata su mobile o desktop (mai per chi visita il sito dal browser)
- Pulsante **Installa aggiornamento** che svuota le vecchie cache del Service Worker, attiva la nuova versione e ricarica l'app senza toccare preferiti, ricerche recenti o impostazioni
- Nuovo riquadro **App e Aggiornamenti** nell'Area Personale con versione corrente, controllo manuale aggiornamenti, rilettura novità e pulsante **Ricarica cache app**
- Generazione automatica di `public/version.json` e del nome cache versionato in `public/sw.js` durante la build (`scripts/build_pages.py`)
- Regole `Cache-Control` dedicate in `vercel.json` per `/sw.js`, `/version.json` e `/manifest.webmanifest`

## v1.0.0 — Prima versione pubblica (2026-12-24)

_La numerazione riparte da qui. Le versioni interne precedenti arrivavano alla 6.25.1._

### Dati: verifica completa contro i CSV del MIMIT
- **33 distributori siciliani recuperati**, tra cui tutti quelli di Favara e Canicattì: una virgoletta non chiusa nell'anagrafica faceva sparire le righe successive. Recuperati anche gli impianti col separatore `|` nel nome (222 in tutta Italia in totale)
- Media nazionale: esclusi i prodotti speciali che passavano il filtro (es. "Benzina WR 100", "Gasolio Gelo")
- Il sito mostra la data dei prezzi, cioè il giorno prima della pubblicazione, e non quella dell'aggiornamento
- Grafico trend: asse per data reale, con i giorni senza dati visibili come vuoti
- "Semaforo del pieno": i centesimi al giorno erano moltiplicati per 10
- Striscia informativa: il risparmio è in euro ogni 50 €, non in percentuale
- "Da ieri" compare solo se il confronto è con il giorno prima
- Prezzi con i 3 decimali reali, come alla pompa: prima erano arrotondati per eccesso al centesimo
- Aggiornamento: un avvio ogni ora dalle 9, dopo la pubblicazione del MIMIT. Quelli inutili si fermano subito
- Download dal dominio attuale del MIMIT, in HTTPS (il vecchio resta di riserva)

### Spiegazioni riallineate al codice
- "Come funziona", FAQ, articoli e Radarino descrivono ciò che la pipeline fa davvero: orario, fascia di prezzo 1,20–2,60 €/L, tentativi di download, verifica OpenStreetMap, badge AFFIDABILE
- Nuovo test che blocca le differenze tra i numeri scritti sul sito e quelli usati dal codice

### Sicurezza
- Pagina classifica: i testi che arrivano dai CSV vengono neutralizzati prima di essere mostrati

### Newsletter rimossa
- Il report via email non esiste più: Gmail segnalava gli invii come spam e ha limitato l'account. Spiegazione in `/articoli/addio-newsletter.html`
- `main.py` e `output/sender.py`: eliminato l'invio email. `sender.py` continua a generare storici, JSON e `index.html`
- Eliminati gli endpoint `api/` (iscrizione, conferma, disiscrizione, contatore) e `destinatari.txt`
- Eliminate le pagine newsletter e disiscrizione, con redirect verso l'articolo
- Nessun secret più necessario, né in GitHub Actions né in Vercel

### Progetto open source
- Codice con licenza MIT (`LICENSE`) nel nuovo repository [radar-benzina](https://github.com/collabwithglab-rgb/radar-benzina)
- README riscritto per chi arriva da fuori, nuovi `CONTRIBUTING.md` e `SECURITY.md`

### Sito
- Hero rifatta partendo dall'originale: titolo centrato, due pulsanti e tre dati apribili, senza riquadri
- App: rimosso il banner automatico, resta il pulsante "Installa l'app" nella hero
- Mappa: OpenStreetMap come sfondo predefinito. La chiave CARTO non è più nel codice: chi la vuole inserisce la propria da "Stile mappa"
- FAQ: nuova `faq-open-source`, `faq-newsletter` ora spiega la chiusura, rimossa `faq-disiscrizione`

### Invariato
- Pipeline dati, soglie, flag `incerto` e layout di `template.html`

_Le note di diverse versioni tra la 6.13.0 e la 6.25.0 sono nel blog (`blog/patches.json`)._

---

## v6.12.0 — Site restructuring pilot (2026-04-28)

### Nuove pagine
- `/classifica.html` — Top 3 per ognuna delle 14 zone siciliane, benzina e gasolio, con badge e link navigazione
- `render-classifica.js` — modulo JS dedicato, DOM API pure (no innerHTML)

### Homepage
- Hero redesign: tagline "Il prezzo **onesto** della benzina in Sicilia.", proof strip live (benzina/gasolio/stazioni), trust line con run_hash
- Hero keyword highlight: effetto evidenziatore animato su parole chiave del sottotitolo
- Sezione Top 3 sostituita con CTA card → `/classifica.html`
- Sezione Legenda migrata come ultimo accordion FAQ (`id="legenda"` mantenuto)
- Sezione Prezzi compattata in strip orizzontale
- Navbar: rimosso link "Top 3", aggiunto "Classifica"

### Infrastruttura
- Build Jinja2: `scripts/build_pages.py` + `scripts/pages.json` + template system (`_base.html.j2`, partials)
- CSS split: `tokens.css` / `base.css` / `components.css` / `pages.css`
- Tutti i 97 element ID preservati, `data.json` e `sicilia_completa.json` invariati

---

## v6.3  (fix review)
- **[FIX #1]** `genera_html`: rimossa chiave `zones` (dead code) — unica chiave corretta è `zone`
- **[FIX #2]** Rimosso dead code post-migrazione Jinja2: `_e`, `_pill`, `_badge_self_html`,
  `_riga_stazione`, `_header_tipo`, `_blocco_carburante`, `_blocco_zona` (nessuna era
  raggiungibile dal template da v6.0)
- **[FIX #3]** `genera_html`: `col_self` ora passato al template — il badge SELF è visibile
- **[FIX #4]** `aggiorna_storico`: conversione `to_datetime` eseguita **prima** del filtro,
  eliminando il confronto `str/Timestamp` che funzionava solo per coincidenza
- **[FIX #5]** `_statistica_robusta`: warning esplicito su serie con singolo valore
- **[FIX #6]** `invia_email`: `_leggi_destinatari()` spostata prima dell'apertura SMTP —
  la connessione non viene aperta se la lista è vuota o il file mancante
- **[FIX #7]** `genera_html`: `SimpleNamespace(**_C)` sostituisce il fragile `type()` hack
- **[FIX #8]** Config dataclass `Config` + singleton `_CONFIG`: sostituisce le 5 variabili
  globali mutabili (`PROVINCE_SICILIA`, `ZONE_INTERESSE`, `ZONE_INDIRIZZO`,
  `RANGE_PREZZI`, `REGOLE_FALLBACK`); `carica_config()` restituisce il `Config` aggiornato
- **[FIX #9]** Docstring modulo snellita — changelog spostato in questo file
- **[NOTE #10]** Test unitari consigliati per: `_normalizza_comune`, `_statistica_robusta`,
  `_estrai_dati_zona`, `aggiorna_storico`

## v6.2
Fix BytesIO: `invia_email` adattata al nuovo contratto di `grafico.py`
(`io.BytesIO` invece di `Path`); rimosso `os.remove()` obsoleto;
fix `UserWarning dtcomu`: aggiunto `dayfirst=True` a `pd.to_datetime`.

## v6.1
Separation of Concerns: logica grafico estratta in `grafico.py`
(`crea_grafico_trend`); `aggiorna_storico()` UPSERT su `storico.csv`
(ultimi 30 giorni, TIMEZONE-aware); `invia_email` ristrutturata in
`MIMEMultipart("related")` con immagine allegata via CID `<grafico_trend>`;
cleanup automatico `trend.png` dopo l'invio.

## v6.0
Refactoring MVC: HTML estratto in `template.html` (Jinja2), `main.py`
contiene solo logica Python; fix strutturale Dark Mode: `linear-gradient`
rimosso dall'header, `background-color` tinta unita `#1c1c1e`, testo
ripristinato a `#ffffff` puro per inversione coerente Apple Mail.

## v5.9
Meta tag `color-scheme` e `supported-color-schemes` nel head HTML per
attivare il supporto Dark Mode in Apple Mail/iOS e far rispettare
le forzature CSS `#fffffe`.

## v5.8
Dark mode fix: `#ffffff` → `#fffffe` (off-white) in header per prevenire
inversione Apple Mail; `ZONE_FALLBACK` hardcodata → `REGOLE_FALLBACK` dict
da `config.json` (chiave opzionale `"regole_fallback"`); `_estrai_dati_zona`
riscritta con motore agnostico: metodi `radice`, `ignora_spazi`, `alias`.

## v5.7
Fix data loss `ZONE_FALLBACK`: ricerca inclusiva (`str.contains`) ora
logica PRIMARIA (non fallback) per PATERNO/PIANO TAVOLA, prevenendo
la perdita dei record con formattazione mista (es. `"PATERNO CT"`).

## v5.6
Refactoring architetturale matching comuni: `ZONE_FALLBACK` whitelist;
`_estrai_dati_zona` (match preciso == default, fallback selettivo solo
per zone problematiche); `genera_report_data` usa `_estrai_dati_zona`;
`_blocco_zona` ripristinata al comportamento modulare.

## v5.5
`_blocco_zona`: `str.contains` con regex word-boundary per matching
robusto contro spazi invisibili MIMIT (es. `"PATERNO "`); emoji 🧭
nell'intro box per coerenza con il titolo sezione; badge SELF →
premium pill (`#FEF08A/#854D0E`, `border-radius:12px`, `padding:3px 8px`).

## v5.4
Badge SELF → "System Yellow" (`#FFCC00/#000000`, no bordo, `fw:800`)
per massimo contrasto in Dark Mode iOS/Gmail; emoji 📍 aggiunta
dentro il badge comune del Top 3 Sicilia; titolo sezione Radar
Locale cambiato da 📍 a 🧭 per differenziare la gerarchia visiva.

## v5.3
Badge SELF → giallo (`#fffbe6/#664d03` con bordo `#ffe58f`) in tutta la mail;
badge comune Top 3 Sicilia → blu (`#cce0ff/#003080` con bordo `#add8e6`);
wrapper `nowrap` sui badge previene a-capo su mobile.

## v5.2
Badge comune (oro/giallo Apple) nel Top 3 Sicilia: `_riga_stazione`
accetta `mostra_comune=False` (default); `True` attivato solo per righe_b/d
in `genera_html`; Radar Locale invariato (nome già nel titolo card).

## v5.1
Fix encoding robusto in `_normalizza_comune`: uppercase PRIMA di NFKD
(risolve mismatch `'PATERNÒ'` latin1 MIMIT vs `'Paternò'` JSON UTF-8),
roundtrip UTF-8 sanitizza caratteri invisibili, rimozione backtick;
`carica_config()` logga `repr()+bytes` di ogni zona (debug encoding);
`_blocco_zona` logga candidati simili quando una zona non trova match.

## v5.0
Refactoring Enterprise: gerarchia eccezioni (`RadarError/DownloadError/
DataValidationError/ConfigError`); `sys.exit` SOLO in `main()`; decoupling
`genera_report_data` (Pandas) + `genera_html` (dict→HTML); `carica_config()`
da `config.json`; maschere booleane pre-calcolate; `time.sleep(1.5)`
anti-rate-limit SMTP; minificazione HTML conservativa (`_minifica_html`).

## v4.1
`ZONE_INTERESSE`/`INDIRIZZO` con grafia accentata corretta per l'HTML;
dedup cronologico tramite colonna `dtcomu` (sort desc → `keep='first'`);
regex carburante con word-boundary flessibile (`\b(?:benzina|gasolio)\b`);
`_statistica_robusta`: mediana + fallback trimmed mean 10°–90° su IQR > 0.30.

## v4.0
Data cleaning: filtro self-service applicato su `df_prezzi` PRIMA del merge;
`drop_duplicates` su `idimpianto+carburante` post-merge (`keep='first'`);
`_trova_colonna_self` fail-hard; trimmed mean 5°–95° per medie nazionali;
`RANGE_PREZZI` stretti (1.20–2.40); fix omonimia comuni.

## v3.x — v2.x
_(vedere git history)_
