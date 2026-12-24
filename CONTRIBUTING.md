# Contribuire a Radar Benzina

Grazie per l'interesse. Puoi [aprire una issue](https://github.com/collabwithglab-rgb/radar-benzina/issues) per segnalare un problema o proporre un'idea, oppure una pull request con la modifica già pronta. Per i cambiamenti grandi conviene parlarne prima in una issue.

## Segnalare un prezzo sbagliato

Indica stazione, comune, carburante, prezzo mostrato e prezzo reale. Tieni presente che il sito mostra i prezzi comunicati dai gestori al MIMIT: se il dato è sbagliato alla fonte, qui possiamo solo marcarlo come incerto.

## Regole sui dati

La domanda da farsi prima di ogni modifica è: *rende i dati più veritieri, o almeno non li peggiora?*

- **Le anomalie si marcano, non si rimuovono.** Un prezzo sospetto riceve `incerto=True` e resta visibile.
- **Solo mediana**, mai media aritmetica.
- **I nuovi controlli avvisano, non bloccano.** L'esecuzione si interrompe solo se i dati sono inutilizzabili.
- **Se una verifica non riesce, il risultato è "non verificabile"** e non viene mai mostrato come conferma.
- L'ordine dei passaggi in `processa_dati()` conta: non cambiarlo senza averne discusso.
- Il sito legge medie e Top 3 da `public/data.json`, non li ricalcola da `public/sicilia_completa.json`.

Restano fuori dal progetto le altre regioni, i carburanti premium nelle medie, i servizi a pagamento e qualsiasi forma di tracciamento.

## Modificare il codice

1. Installa le dipendenze con `pip install -r requirements.txt` (Python 3.12).
2. Non modificare a mano le pagine HTML in `public/`: cambia i template in `scripts/_templates/` ed esegui `python scripts/build_pages.py`.
3. Non modificare il layout di `template.html` senza averne parlato prima in una issue.
4. Esegui i controlli:

   ```bash
   python test_fixes.py
   node --check public/js/<file>.js    # per ogni file JavaScript modificato
   ```

5. Se hai lanciato `python main.py`, non includere nella pull request i file dati che ha riscritto: li aggiorna il workflow quotidiano.

Testi, commenti e commit sono in italiano. Formato dei commit: `<tipo>(<ambito>): <descrizione>`, per esempio `fix(site): corregge il filtro per provincia`.

**Non inserire mai dati personali, password o chiavi private** in codice, issue o pull request: il repository è pubblico.

Inviando un contributo accetti che sia distribuito con la [licenza MIT](LICENSE) del progetto.
