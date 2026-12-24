# CLAUDE.md

Guida operativa per Claude Code su questo repository.

## Progetto

Radar Benzina v1.0.0 (prima versione pubblica; la numerazione interna precedente arrivava alla 6.25.1): pipeline giornaliera che scarica i CSV MIMIT dei prezzi carburante, li filtra per la Sicilia, calcola statistiche robuste (mediana) e genera i JSON del sito piu un report HTML statico. Gira su GitHub Actions, con avvii programmati ogni ora dalle 9:07 italiane (`scripts/serve_aggiornare.py` salta quelli inutili). Il sito Vercel e statico (`public/`) e legge quei JSON. Non esistono backend, API o invio email.

Il progetto e **open source** (licenza MIT) e il repository e **pubblico**: https://github.com/collabwithglab-rgb/radar-benzina

> **Regola assoluta: mai committare dati personali o segreti.** Niente indirizzi email di utenti, password, token o chiavi private in codice, dati, documentazione, screenshot, log o messaggi di commit. Cio che entra nella cronologia git resta leggibile anche dopo la cancellazione del file. Unica email ammessa: quella di §6.7.

## Comandi

```bash
py main.py                        # Windows: esecuzione completa, riscrive i file dati (python main.py su Linux/CI)
py test_fixes.py                  # Suite test unitari e di regressione
py scripts/build_pages.py         # Rigenera pagine HTML statiche, radarino_data.js, sitemap.xml e minifica CSS
pip install -r requirements.txt   # pandas, jinja2, matplotlib, scipy
```

CI/CD: `.github/workflows/orologio.yml` (aggiornamento giornaliero), `blog_patches.yml` (note di rilascio automatiche), `secrets-scan.yml` (gitleaks).

Secrets: nessuno da configurare, ne in GitHub Actions ne in Vercel.

Test automatizzati locali: `py test_fixes.py` (unit/regressione backend) e `tests/e2e.js` (Playwright manuale sul sito).

---

## 1. North Star (obiettivo non negoziabile)

**Affidabilita dei dati.** I prezzi mostrati devono essere veritieri e il piu vicini possibile alla realta. Ogni decisione di design, refactor, fix e ottimizzazione deve passare la domanda:

> *"Questa modifica rende i dati piu veritieri, o almeno non li peggiora?"*

Se la risposta e "peggiora anche di poco" -> STOP e chiedere.

Corollari:
- Meglio mostrare un dato marcato come incerto che uno pulito ma sbagliato (trasparenza > pulizia silenziosa)
- **Best-effort, non crash early** (vedi §6.6): pubblicare dati parziali con anomalie evidenziate piuttosto che saltare una giornata. Crash SOLO se dati completamente inaffidabili (dataset vuoto, corruzione CSV > 5%, encoding rotto)
- Meglio ammettere "non verificabile" (OSM `None`) che inventare una conferma

---

## 2. Hard Constraints (non violabili)

1. **Gratuito al 100%**. Nessuna API a pagamento, nessun servizio in abbonamento
2. **Autonomo**. GitHub Actions ogni giorno, primo avvio alle 9:07 Europa/Roma (il MIMIT pubblica verso le 8:45), zero intervento manuale
3. **Deploy**: pipeline su GitHub Actions (free tier), frontend su Vercel (Hobby plan), stato in file committati nel repo via CI (`[skip ci]`)
4. **Nessuna dipendenza esterna bloccante** oltre al MIMIT. OSM e best-effort (cache + fail-safe `None`)
5. **Zero secrets**: pipeline e sito funzionano senza credenziali. Se una modifica ne richiede una, fermarsi e chiedere
6. **Python 3.12**, stack corrente (pandas, jinja2, matplotlib, scipy). Niente framework web

---

## 3. Architettura

> Numeri di sezione mancanti (3.5, 3.8, 4.6, 9.3): riguardavano la newsletter, rimossa in v1.0.0. Non riutilizzarli.

### 3.1 Pipeline `main.py`

Pipeline sequenziale, ordine critico:

1. `carica_config()` — Valida config.json
2. `scarica_dati()` — Download parallelo CSV MIMIT (prezzi + anagrafica)
3. `processa_dati()` — Pipeline 14 step (vedi §3.2)
4. Guard dataset vuoto
5. `genera_report_data()` — Medie, top3, zone, badge, OSM, run_hash
6. `aggiorna_storico()` / `aggiorna_storico_stazioni()` — Rolling window
7. `_arricchisci_report()` — Risparmio + trend 7gg
8. `crea_grafico_trend()` — PNG in memoria (matplotlib)
9. `genera_html()` — Rendering Jinja2
10. `salva_index_html()` — Report statico `index.html` nella root (grafico CID -> base64)
11. `salva_data_json()` — Frontend Vercel
12. `salva_sicilia_completa()` — Ricerca globale

I file pubblicati (step 10-12) si scrivono solo quando il report e completo: se un passo precedente fallisce, il sito resta all'ultima versione valida.

### 3.2 Pipeline `processa_dati` (ordine critico, non modificare senza discutere)

1. Verifica colonne obbligatorie
2. Pre-filtro self-service
3. Normalizzazione idimpianto
4. Merge prezzi x anagrafica + init flag `incerto=False`
5. Conversione prezzo numerica
6. Filtro carburante: solo i nomi esatti "Benzina" e "Gasolio" (parole chiave come riserva)
7. Deduplicazione cronologica (keep=first dopo sort dtcomu DESC)
8. Filtro staleness 10gg (`STALE_DAYS = 10`) + colonna `giorni_fa` (step 8c, sorgente unica)
8b. Medie nazionali (PRIMA del filtro Sicilia, tutto il dataset Italia)
9. Validazione province siciliane + coordinate (bounding box Sicilia)
10. Sanity check prezzi -> marca `incerto=True` (mai rimosse)
11. Outlier IQR per-provincia e famiglia carburante (rolling 7gg) -> marca `incerto=True`
11b. Consistenza temporale vs storico per-stazione (>10% deviazione su ultimi 14gg puliti) -> marca `incerto=True`
12. Diagnostica coerenza benzina/gasolio (LOG ONLY)
13. Guard post-filtro (`MIN_RIGHE_SICILIA`)
14. Normalizzazione testo + canary encoding

**Principio**: anomalie MARCATE, mai eliminate. Il flag `incerto` e la sorgente di verita.

### 3.3 Moduli

| Modulo | Responsabilita |
|---|---|
| `core/config.py` | Costanti, eccezioni (`RadarError` ->), dataclass `Config`, palette, `VERSIONE` |
| `core/utils.py` | `normalizza_comune()`, `fmt_media()`, `fsync_rename()` |
| `core/downloader.py` | Download CSV (virgolette come testo: `QUOTE_NONE`, non cambiarlo) con cache 4h, retry esponenziale, fallback URL |
| `core/processor.py` | Pipeline 14 step (vedi sopra) |
| `core/report.py` | Statistiche (solo mediana), OSM spot-check, badge affidabilita, run_hash |
| `core/observability.py` | Audit trail non-bloccante (`logs/run_meta.json`, `logs/anomalies.log`) |
| `output/sender.py` | HTML Jinja2, storico CSV/JSON, index.html, data.json, sicilia_completa.json (nome storico: non invia piu nulla) |
| `grafico.py` | Grafico trend 30gg Apple Card style (matplotlib, spline cubica, fade gradient) |

### 3.4 Output differenziati

| Output | Scope | Filtro incerto | Note |
|---|---|---|---|
| `data.json` | Aggregati Sicilia + zone + storico 90gg | Medie/top3 ESCLUDONO incerti; zone locali MANTENGONO con badge | Frontend card/grafici |
| `sicilia_completa.json` | TUTTA la Sicilia, tutte le stazioni | INCLUDE incerti con flag (`include_incerto: true`) | Solo barra di ricerca |
| `index.html` (root) | Report statico: aggregati Sicilia + comuni in `config.json -> zone_interesse` | Identico a `data.json` | Da `template.html`, grafico in base64 |

**Regola frontend**: `sicilia_completa.json` serve SOLO alla ricerca. Il frontend NON deve ricalcolare top3/medie da qui — deve leggerli da `data.json`.

### 3.6 Badge e flag (non rompere)

- **`winner`**: Top3 primo posto, non stale (`loop.first and not (giorni_fa >= 7)`)
- **`affidabile`**: storico 14gg+, >=25% apparizioni, <10% incerto — badge blu
- **`incerto`**: flag dal df (sanity range o IQR outlier) — badge rosso
- **`non verificato`**: `osm_ok is False` esplicito — badge grigio
- **`freschezza`**: `giorni_fa >= 2/3/5/7/10` — badge progressivi (`.b-f2` dal 2° giorno sul sito, da 3gg nel report statico)

Invariante: `osm_ok in {True, False, None}` dove `None` = non verificabile (mai visualizzato come positivo).

### 3.7 Run hash

SHA256 short (16 char) di medie + top3 ids + zone ids. Iniettato in `data.json` e `sicilia_completa.json`. Prova crittografica che i due file derivano dalla stessa esecuzione.

---

## 4. Guardrail — segnalare PRIMA di agire

Se una richiesta tocca uno di questi punti, fermarsi, segnalare citando la sezione, e chiedere conferma esplicita.

### 4.1 Cost / dependency
- Qualsiasi servizio a pagamento (API, geocoding, database, CDN, LLM)
- Qualunque "integra con..." che implichi abbonamento

### 4.2 Reliability
- Rimuovere il flag `incerto` o pulire silenziosamente gli outlier
- Sostituire la mediana con la media aritmetica
- Abbassare `MIN_RIGHE_DATASET` / `MIN_RIGHE_SICILIA`
- Rimuovere `STALE_DAYS` o allargarlo oltre 14 giorni
- Rendere OSM bloccante
- Sostituire scritture atomiche (`fsync_rename`) con write diretti
- Rimuovere `run_hash`
- Scrivere i file pubblicati prima che il report sia completo

### 4.3 Scope creep
- Estendere a province non siciliane
- Aggiungere carburanti premium nelle medie
- Inserire tracking/analytics
- Reintrodurre newsletter, invii email o raccolta di dati personali (vedi §6.3)

### 4.4 Report statico: UI LOCKED
Il design di `template.html` (nato come template email, oggi genera `index.html` nella root) e LOCKED. NON modificare layout, colori, struttura HTML, spacing. Qualunque modifica richiede richiesta esplicita + conferma di Giuseppe.

Il sito Vercel (`public/`) e invece sviluppo aperto: liberta di proporre miglioramenti UI/UX.

### 4.5 Pipeline
- Modificare l'ordine degli step di `processa_dati`
- Calcolare `giorni_fa` fuori da processor.py step 8c
- Ricalcolare top3/medie nel frontend da `sicilia_completa.json`
- Rimuovere canary encoding o soglia bad_lines > 5%

---

## 5. Decisioni di design (il "why")

- **Anomalie marcate, mai rimosse**: un dato con badge "INCERTO" e piu utile di uno che sparisce
- **Solo mediana** (mai media aritmetica): zero sensibilita agli outlier, nessun parametro di tuning, coerenza temporale col grafico storico
- **Consistenza temporale** (step 11b): confronto prezzo di oggi vs mediana storica per-stazione sugli ultimi 14 giorni puliti. Deviazioni >10% marcate incerto. Cattura errori di data entry che passano indenni da range check e IQR
- **OSM fail-safe `None`**: meglio "non verificabile" che conferma falsa
- **IQR rolling 7gg**: stabilizza il set degli INCERTO, evita oscillazioni giornaliere
- **Prezzi con 3 decimali sul sito**: come alla pompa, nessun arrotondamento (`prezzoTesto()` in `utils.js`)
- **Run hash**: unica prova che due file pubblicati provengono dalla stessa esecuzione
- **Grafico in base64** in `index.html`: evita file o link esterni che possono rompersi
- **Scritture atomiche con fsync**: il CI fa commit dopo la run; un file a meta romperebbe lo stato
- **Cache MIMIT 4h**: serve a chi rilancia la pipeline in locale; in CI ogni runner parte senza cache
- **Scope report statico vs ricerca**: report e classifica per comune = solo zone_interesse, ricerca del sito = tutta la Sicilia (by design)
- **Newsletter rimossa (v1.0.0)**: Gmail segnalava gli invii come spam e ha limitato l'account. Un servizio di invio professionale avrebbe introdotto costi e dati personali da gestire

---

## 6. Decisioni confermate da Giuseppe

### 6.1 Frontend Vercel
Static HTML in `public/` nello stesso repo. No Next.js, no framework. Vercel free tier.

### 6.2 Test automatici
Liberta totale: aggiungere test se utili, nessun setup obbligatorio. Criterio: semplicita + utilita reale.

### 6.2b Test E2E Playwright (presenti, da mantenere)
Esistono `tests/e2e.js` (focus mode ricerca sito Vercel) + `tests/focus-manual.md` (checklist manuale dispositivi reali). `package.json`/`node_modules` sono locali (gitignored). Non girano in CI, esecuzione manuale. Non cancellare senza discutere. Se aggiungi feature UI a `public/` che tocca ricerca/focus, valutare aggiornamento E2E.

### 6.3 Pubblico e newsletter
Audience: chiunque usi il sito o legga il codice. Qualita professionale, tono chiaro e credibile. La newsletter e stata chiusa per decisione di Giuseppe: non riproporla.

### 6.4 Espansione futura
Sicilia-only, nessuna espansione pianificata. Priorita: perfezionare qualita e stabilita.

### 6.5 Lingua
Italiano sempre. Tono flessibile, preferire chiarezza.

### 6.6 Strategia anomalie — IMPORTANTE
Best-effort, NON crash early. Pubblicare dati disponibili con anomalie evidenziate (flag `incerto`, badge, warning). Crash SOLO se dati completamente inaffidabili. Nuovi controlli: default a `log.warning` + flag visivo, mai `raise` a meno che il dato sia oggettivamente inutilizzabile.

### 6.7 Email di contatto pubblico
`collab.with.glab@gmail.com` — unica email da usare in tutti i testi rivolti all'utente (sito, note legali, documentazione). Non usare mai altri indirizzi, in nessun file del repository.

---

## 7. Principio di evoluzione — NO regressioni

### 7.1 Regola base
Ogni modifica deve migliorare il sistema oppure lasciarlo invariato. Mai peggiorarlo.

### 7.2 Priorita assolute (ordine non negoziabile)
1. Qualita e veridicita dei dati
2. Stabilita della pipeline
3. Coerenza output (`data.json` <-> `sicilia_completa.json` <-> `index.html`)
4. Performance
5. UI/UX

Una modifica che migliora UI ma peggiora i dati -> VIETATA.

### 7.3 Trade-off
Se una modifica introduce miglioramenti in un'area ma regressioni in un'altra: NON implementare. Chiedere conferma a Giuseppe.

### 7.4 Bug fixing consentito senza chiedere
Fixare bug minori, migliorare robustezza, aggiungere controlli difensivi. Purche non introducano regressioni.

### 7.5 Approccio
Preferire: miglioramenti incrementali, refactor sicuri, aggiunta di controlli.
Evitare: riscritture massive, modifiche aggressive senza validazione.

---

## 8. Checklist operativa per Claude

Prima di qualunque modifica non banale:

- [ ] §1: migliora veridicita dei dati (priorita #1)?
- [ ] §4 Guardrail: tocco qualcuna delle red flag? -> segnalare
- [ ] §4.4: sto toccando template.html? -> stop, chiedere conferma esplicita
- [ ] §6.6: il controllo che aggiungo e warning+flag (default) o raise?
- [ ] §7.3: c'e una regressione potenziale? -> chiedere se beneficio > costo

Se un prompt viola uno di questi, rispondo citando la sezione e chiedo conferma prima di agire.

---

## 9. Workflow locale e debug

### 9.1 Esecuzione locale
`python main.py` non invia nulla, ma riscrive i file dati tracciati da git (vedi "File dati" in fondo). Dopo una prova, ripristinarli con `git restore <file>`: li aggiorna il CI.

### 9.2 Debug prezzo anomalo — checklist ordinata
Quando un prezzo mostrato sembra sbagliato, guardare in ordine:
1. `logs/run_meta.json` — sommario run (righe filtrate, medie, run_hash)
2. `logs/anomalies.log` — eventi di marcatura `incerto` (sanity/IQR/consistenza temporale)
3. `storico_iqr.json` — bounds IQR per-provincia (stato del giorno)
4. `storico_stazioni.json` — serie storica per singola stazione, flag `incerto` per data
5. `public/sicilia_completa.json` — stato esportato finale (campo `incerto: true`)

Interpretazione:
- Prezzo chiaramente sbagliato ma NON marcato `incerto` -> bug in `processor.py` step 10/11/11b
- Prezzo marcato `incerto` ma mostrato come normale -> bug in rendering (`template.html` o frontend)
- Stazione assente in `sicilia_completa.json` -> filtro province/coord Sicilia (step 9) o staleness 10gg (step 8)

---

## 10. Convenzioni repo

### 10.1 Branch naming
`feat/<nome>`, `fix/<nome>`, `test/<nome>`, `docs/<nome>`. Merge su `main`.

### 10.2 Commit style
`<tipo>(<scope>): <descrizione breve>` in italiano. Esempi dal repo: `feat(site):`, `test(site):`, `test(manual):`. Mantenere.

### 10.3 Bump `VERSIONE`
Costante a `core/config.py:44`. Semver informale:
- **PATCH** (1.0.0 -> 1.0.1): bugfix, controlli difensivi, doc
- **MINOR** (1.0.0 -> 1.1.0): nuovi step pipeline, nuovo output, feature sito
- **MAJOR** (1.0.0 -> 2.0.0): breaking change su pipeline/JSON o rimozione di funzioni

Bump obbligatorio quando cambiano formato output (`data.json`, `sicilia_completa.json`) o ordine pipeline.

---

## 11. Comunicazione con Claude (token budget)

Claude propone e motiva, Giuseppe decide e valida. Di conseguenza:

### 11.1 Stile risposta
- Niente preamboli ("certo!", "ottima domanda", "sto per..."). Entrare diretto
- Italiano semplice, zero gergo gratuito. Quando serve un termine tecnico, spiegarlo in una riga
- Preferire riferimenti `file:riga` invece di incollare blocchi di codice
- Conclusione in 1-2 frasi max: cosa e cambiato, cosa resta da fare
- Non chiedere "vuoi che proceda?" se il task e chiaro e non tocca §4 guardrail

### 11.2 Scelta modello — convenzione operativa
Claude Code **non cambia modello da solo** a meta sessione: e Giuseppe a fare `/model sonnet` o `/model opus`. Serve una convenzione esplicita.

**Default sessione: Sonnet 4.6** (piu veloce, token-efficient).

Usare **Opus 4.7** solo per:
- analisi architetturale profonda (rivedere pipeline, ordine step, invarianti)
- debug complesso multi-file
- review critica di algoritmi sui dati (processor, report, badge)
- decisioni con trade-off §7.3

All'inizio di ogni turno Claude DEVE:
1. Valutare complessita del task (semplice/mirato vs analisi profonda)
2. Se modello attivo e Opus 4.7 ma task e semplice/mirato -> suggerire in UNA riga `/model sonnet` e procedere (non bloccare)
3. Se modello attivo e Sonnet ma task richiede ragionamento profondo -> suggerire `/model opus` PRIMA di iniziare e attendere (evita analisi superficiale)

**Esempi concreti:**
| Richiesta | Modello |
|---|---|
| "rinomina funzione X in Y" | Sonnet |
| "aggiungi un log in sender.py" | Sonnet |
| "il prezzo di Catania oggi e sbagliato, perche?" | Sonnet (debug mirato) |
| "aggiungi badge freschezza nel template" | Sonnet (ma §4.4: chiedere conferma) |
| "rivedi coerenza step 10-11-11b, ha senso l'ordine?" | Opus |
| "proponi refactor di processor.py" | Opus |
| "review completa della pipeline" | Opus |

### 11.3 Cosa fare senza chiedere
Modifiche piccole e ovvie, non-guardrail (§4): procedere subito. Chiedere solo se:
- tocco §4 (Guardrail)
- ambiguita reale nella richiesta
- regressione potenziale §7.3

---

## 12. Checklist pre-push (OBBLIGATORIA prima di ogni `git push`)

Leggere sempre prima di committare e pushare. Ogni voce corrisponde a un errore reale gia commesso.

### 12.1 File HTML generati automaticamente
- `public/index.html` NON va mai editato direttamente: si rigenera da `scripts/_templates/index.html.j2` con `py scripts/build_pages.py` (un eventuale pre-commit hook locale non e versionato: non darlo per scontato)
- Qualunque modifica HTML alla homepage va fatta nel template `.j2`, non in `public/index.html`
- Stesso vale per tutte le pagine elencate in `scripts/pages.json` e per gli articoli in `public/articoli/`

### 12.2 Rewrite completo di un file JS con Write tool
Quando si usa il Write tool per riscrivere un file JS (es. per aggirare l'hook XSS su Edit):
- **Diff obbligatorio**: `git diff HEAD -- <file>` o `git show <commit>:<file> | tail -30` per verificare che nulla sia stato omesso
- Controllare in particolare la **coda del file**: inizializzazione, bootstrap call, export
- In `public/js/app.js`: le ultime righe DEVONO contenere `loadSiteData()` + il blocco `buildAcIndex` — senza di esse nessun dato viene mai fetchato e il sito appare vuoto

### 12.3 Stringhe JS con apostrofi
- Stringhe single-quoted `'...'` non possono contenere apostrofi dritti `'` (U+0027) non escapati
- Se il testo contiene apostrofi (es. "un'occhiata", "dell'altro"), usare doppi apici `"..."` come delimitatori
- Dopo ogni rewrite di file JS: `node --check <file>` per verificare la sintassi prima del commit

### 12.4 Verifica funzionale minima post-modifica JS
Prima di pushare modifiche a `public/js/app.js` o ai file di rendering:
1. `node --check public/js/app.js` — syntax check
2. Grep per `loadSiteData()` in app.js — deve essere presente
3. Se il rewrite ha rimosso funzioni: confrontare con `git show HEAD:public/js/app.js` per trovare omissioni

### 12.5 Dati personali e segreti
Il repo e pubblico. Prima di ogni commit controllare `git diff --staged`: nessun indirizzo email diverso da quello di §6.7, nessuna password, token, chiave privata o log con dati di utenti.

---

## 13. Cross-linking tra sezioni del sito

### 13.1 Convenzione ID FAQ
Ogni `<details>` nella sezione FAQ del template `scripts/_templates/index.html.j2` DEVE avere `id="faq-<slug>"`.
Lo slug è in italiano, lowercase, con trattini. Esempi: `faq-mediana`, `faq-anomalia`, `faq-fonte-dati`.

### 13.2 Classe CSS per cross-link
- `.xlink` — link a sezioni interne (FAQ, Come Funziona, ricerca). Colore accent (blu).
- `.xlink-blog` — link ad articoli blog. Colore viola (`--purple`).
- Template link: `<a href="/#faq-<slug>" class="xlink">testo visibile</a>`
- Da articoli blog (in `/articoli/`), usare percorso assoluto: `href="/#faq-<slug>"`

### 13.3 Auto-open FAQ
Un inline `<script>` alla fine del `{% block content %}` in `index.html.j2` apre automaticamente un `<details>` FAQ se l'URL contiene `#faq-<slug>`. **NON rimuoverlo.**

### 13.4 Checklist nuovo contenuto
**Nuova FAQ:**
- [ ] Assegnare `id="faq-<slug>"` al `<details>`
- [ ] Cercare se Come Funziona tratta lo stesso tema → aggiungere `.xlink` bidirezionale
- [ ] Cercare se un articolo blog tratta lo stesso tema → aggiungere `.xlink` nell'articolo

**Nuovo articolo blog:**
- [ ] Per ogni concetto chiave, cercare la FAQ → aggiungere `<a href="/#faq-<slug>" class="xlink">`
- [ ] Cercare se Come Funziona copre lo stesso tema → aggiungere link
- [ ] Aggiungere entry in `blog/articles.json`

**Nuova fase in Come Funziona:**
- [ ] Verificare che la FAQ corrispondente esista e sia linkata
- [ ] Aggiungere `.xlink` nella descrizione verso la FAQ

### 13.5 Mappa concettuale
| Concetto | FAQ ID | Fase Come Funziona | Articolo blog |
|---|---|---|---|
| Fonte dati MIMIT | `faq-fonte-dati` | Fase 1 | perche-nato-progetto §01 |
| Aggiornamento giornaliero | `faq-aggiornamento` | Fase 1 | — |
| Mediana robusta | `faq-mediana` | Fase 3 | — |
| Calcolo medie | `faq-calcolo-medie` | Fase 3 | — |
| Anomalie/INCERTO | `faq-anomalia` | Fase 2 | perche-nato-progetto §05 |
| Filtri/stazioni escluse | `faq-filtri` | Fase 2 | — |
| Run hash | `faq-run-hash` | Fase 4 | — |
| Chiusura newsletter | `faq-newsletter` | — | addio-newsletter |
| Codice open source | `faq-open-source` | — | addio-newsletter §05 |
| Installazione come app | `faq-pwa` (+ pulsante `#heroAppBtn` nella hero) | — | addio-newsletter §04 |
| Badge AFFIDABILE | `faq-affidabile` | — | — |
| Ricerca stazioni | `faq-ricerca` | — | — |
| Personalizzazione/Accessibilità | `faq-personalizzazione` | — | — |
| Gratuità | `faq-gratuito` | Fase 1 | perche-nato-progetto §05 |
| Trend storico | `faq-confronto` | — | — |
| Trend → Classifica | — | — | — |

---

**Nuova sezione in pagina secondaria (trend, classifica):**
- [ ] Aggiungere link `.xlink` verso FAQ pertinenti
- [ ] Verificare che la pagina sia linkata dal footer o dalla navbar
- [ ] Se la sezione introduce concetti nuovi, valutare una FAQ dedicata

---

## File dati (auto-generati, committati dal CI)

- `storico.csv` — Medie giornaliere benzina/gasolio (rolling 30gg)
- `storico_stazioni.json` — Prezzi per stazione + flag incerto (rolling 90gg)
- `storico_iqr.json` — IQR per-provincia rolling 7gg
- `osm_cache.json` — Cache verifiche OpenStreetMap (TTL 7gg)
- `index.html` — Report statico generato da `template.html`
- `public/data.json` — Dati strutturati per frontend Vercel
- `public/sicilia_completa.json` — Tutte le stazioni per ricerca globale

## File committati manualmente (non auto-generati)

- `config.json` — Province, zone interesse, range prezzi, regole fallback (soglie e palette sono in `core/config.py`)
- `tests/e2e.js` + `tests/focus-manual.md` — E2E Playwright sito Vercel (no CI)
- `core/config.py` — Costante `VERSIONE` (riga 44)

## Stack

Python 3.12, pandas, jinja2, matplotlib, scipy. Nessun framework web. Deploy via GitHub Actions + Vercel (static).
