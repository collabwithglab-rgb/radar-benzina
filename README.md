<img src=".github/assets/logo.png" width="96" alt="Logo di Radar Benzina">

# ⛽ Radar Benzina

[![Python 3.12](https://img.shields.io/badge/python-3.12-blue.svg?logo=python&logoColor=white)](https://www.python.org/)
[![Licenza: MIT](https://img.shields.io/badge/Licenza-MIT-yellow.svg)](LICENSE)

I prezzi di benzina e gasolio in Sicilia, aggiornati ogni giorno a partire dai dati ufficiali del Ministero delle Imprese e del Made in Italy (MIMIT). Gratuito, senza account e senza pubblicità.

**[Apri Radar Benzina](https://radar-benzina.vercel.app)**

[![La home di Radar Benzina: prezzo di benzina e gasolio in Sicilia e numero di distributori](.github/assets/home-computer.jpg)](https://radar-benzina.vercel.app)

Sul sito puoi cercare i distributori di un comune o vicino a te, vedere la classifica dei più economici e seguire l'andamento dei prezzi rispetto alla media nazionale. I prezzi che sembrano sbagliati non vengono nascosti: restano visibili con il badge **INCERTO**.

> Prima della versione 1.0, la prima pubblica, esisteva anche un report quotidiano via email: [qui racconto perché l'ho chiuso](https://radar-benzina.vercel.app/articoli/addio-newsletter.html).

## Installarlo come app

Radar Benzina è una Progressive Web App: si installa dal browser, senza passare da uno store. Il pulsante **Installa l'app** nella home avvia l'installazione dove il browser lo permette, altrimenti apre la guida.

| Dispositivo | Come fare |
|---|---|
| iPhone, iPad | Apri il sito con Safari → Condividi → **Aggiungi a schermata Home** |
| Android | Apri il sito con Chrome → menu ⋮ → **Installa app** (o **Aggiungi alla schermata Home**) |
| Mac | Chrome o Edge: icona **Installa** nella barra dell'indirizzo. Safari: File → **Aggiungi al Dock** |
| Windows | Chrome o Edge: icona **Installa** nella barra dell'indirizzo |

<img src=".github/assets/home-telefono.jpg" width="260" alt="Radar Benzina su telefono">

## Come funziona

Un workflow GitHub Actions esegue `main.py` una volta al giorno, salva i risultati come file nel repository e Vercel pubblica la cartella `public/`. Non ci sono server applicativi, database o chiavi da configurare.

1. **Download.** Scarica dal MIMIT i CSV con i prezzi e l'anagrafica degli impianti. Il file pubblicato ogni mattina contiene i prezzi in vigore alle 8 del giorno prima.
2. **Selezione.** Tiene solo benzina e gasolio standard in modalità self-service, elimina i doppioni e scarta i prezzi comunicati più di 10 giorni fa.
3. **Media nazionale.** La calcola su tutta Italia, prima di restringere i dati alle 9 province siciliane.
4. **Controllo delle anomalie.** Marca un prezzo come `incerto` in tre casi:
   - è fuori dall'intervallo plausibile definito in `config.json`;
   - è lontano dagli altri prezzi della stessa provincia (metodo IQR);
   - si discosta di oltre il 10% dalla mediana recente della stessa stazione.
5. **Statistiche.** Calcola le "medie" come **mediane**, che un singolo prezzo sbagliato non può spostare in modo significativo. I prezzi incerti sono esclusi da medie siciliane e Top 3.
6. **Verifica della posizione.** Per le stazioni in evidenza controlla se OpenStreetMap conosce un distributore entro 200 metri. Se la verifica non riesce, il risultato resta "non verificabile".
7. **Pubblicazione.** Scrive i file JSON del sito e un report statico (`index.html`).

Se i dati del MIMIT sono vuoti o chiaramente corrotti, l'esecuzione si ferma e il sito continua a mostrare l'ultima versione valida.

## Eseguirlo in locale

Serve Python 3.12.

```bash
git clone https://github.com/collabwithglab-rgb/radar-benzina.git
cd radar-benzina
pip install -r requirements.txt
python main.py
```

`main.py` non invia nulla, ma **riscrive i file dati tracciati da git** (storici, cache OSM, `index.html` e i JSON in `public/`). Per annullare le modifiche ai file dati:

```bash
git restore storico.csv storico_stazioni.json storico_iqr.json osm_cache.json index.html public/data.json public/sicilia_completa.json
```

Per vedere il sito in locale:

```bash
python -m http.server 8765 --directory public
```

Poi apri <http://localhost:8765>.

### Modificare le pagine

Le pagine HTML in `public/` sono generate dai template in `scripts/_templates/`. Modifica il template e poi rigenera:

```bash
python scripts/build_pages.py
```

CSS e JavaScript si modificano invece direttamente in `public/css/` e `public/js/`, tranne `public/js/radarino_data.js`, che è generato da `scripts/radarino_data/`. Lo script minifica i CSS sul posto.

### Test

```bash
python test_fixes.py      # test unitari e di regressione della pipeline
```

I test end-to-end del sito (`tests/e2e.js`) usano Playwright, si lanciano a mano con il sito in ascolto sulla porta 8765 e non girano in CI.

## Creare la tua versione

1. Fai un fork del repository e abilita i workflow dalla scheda **Actions**.
2. Importa il fork in [Vercel](https://vercel.com/). `vercel.json` indica già la cartella da pubblicare: non servono comandi di build né variabili d'ambiente.
3. Avvia a mano il workflow **Aggiornamento prezzi** per verificare che tutto funzioni. Poi parte da solo ogni giorno.

Prima di pubblicarla, cambia questi valori:

- l'indirizzo `radar-benzina.vercel.app`, presente in `scripts/pages.json`, `scripts/build_pages.py`, `output/sender.py` e nei template;
- nome, contatti e informativa privacy del titolare.

### Sfondo della mappa

La mappa funziona subito con OpenStreetMap, senza chiavi. Chi preferisce la grafica di CARTO può [chiederne una gratuita](https://carto.com/basemaps/apikey) e inserirla dal pulsante **Stile mappa**, dove trova anche una breve guida. La chiave resta salvata solo in quel browser. Non scriverla nel codice: il repository è pubblico.

I server di OpenStreetMap sono pensati per un traffico moderato: se la tua versione riceve molte visite, leggi le loro [condizioni d'uso](https://operations.osmfoundation.org/policies/tiles/) e valuta un altro fornitore.

### Comuni e regioni

`config.json` contiene i comuni in evidenza e gli intervalli di prezzo plausibili. Per coprire un'altra regione non basta cambiare le province: vanno adattati anche i limiti geografici in `core/config.py` e i testi del sito.

## Struttura

| Percorso | Contenuto |
|---|---|
| `main.py` | Esegue la pipeline dall'inizio alla fine |
| `config.json` | Province, comuni in evidenza, intervalli di prezzo |
| `core/` | Download, elaborazione, statistiche, log |
| `output/sender.py` | Scrittura di storici, JSON e report statico (il nome risale a quando inviava le email) |
| `grafico.py`, `template.html` | Grafico e layout del report statico |
| `public/` | Il sito pubblicato |
| `scripts/` | Generatore delle pagine e relativi template |
| `blog/` | Elenco di articoli e note di rilascio |
| `.github/workflows/` | Aggiornamento quotidiano, note di rilascio, ricerca di segreti |

I file dati principali sono due: `public/data.json` (medie, Top 3, comuni in evidenza, storico di 90 giorni) e `public/sicilia_completa.json` (tutte le stazioni, usato per la ricerca). Contengono lo stesso `run_hash` quando provengono dalla stessa esecuzione.

## Limiti dei dati

- I prezzi sono quelli **comunicati dai gestori al Ministero**, non rilevati alla pompa. Possono essere in ritardo o sbagliati: fa fede il prezzo esposto al distributore.
- I dati **non sono in tempo reale**: sono quelli del giorno prima, e il sito ne mostra la data. L'aggiornamento è programmato ogni ora dalle 9 finché non trova i prezzi nuovi, ma GitHub può avviarlo più tardi, anche di ore.
- Sono esclusi il servito, i carburanti premium, GPL e metano.
- Il badge INCERTO segnala un'anomalia statistica. Non dimostra che il prezzo sia sbagliato, e la sua assenza non garantisce che sia giusto.

## Fonti e licenze

- **Codice:** [licenza MIT](LICENSE).
- **Prezzi e anagrafica:** open data del MIMIT, rielaborati da questo progetto. La licenza MIT non si applica a questi dati. Per le condizioni di riuso fa fede la [pagina ufficiale del dataset](https://www.mimit.gov.it/it/open-data/elenco-dataset/carburanti-prezzi-praticati-e-anagrafica-degli-impianti).
- **Verifica della posizione e mappa:** dati © [collaboratori di OpenStreetMap](https://www.openstreetmap.org/copyright), con licenza ODbL. Con una chiave personale, lo sfondo della mappa è di [CARTO](https://carto.com/attributions).
- **Leaflet**, incluso in `public/vendor/leaflet/`, mantiene la propria licenza.

Radar Benzina è un progetto indipendente e non è affiliato al MIMIT.

## Contribuire

Segnalazioni e proposte sono benvenute: leggi [CONTRIBUTING.md](CONTRIBUTING.md). Per i problemi di sicurezza segui invece [SECURITY.md](SECURITY.md).

Creato da Giuseppe Pappalardo. Contatti: [collab.with.glab@gmail.com](mailto:collab.with.glab@gmail.com)
