# Focus Mode — Test manuali (da eseguire prima di ogni deploy)

## Setup
- Servire `public/` su porta 8765 e accedere dal dispositivo reale (LAN) o via DevTools device mode.
- Target principali: iPhone (Safari iOS), Android (Chrome), DuckDuckGo mobile.

## Checklist Fase 1 — Mobile

### A. Apertura / chiusura
- [ ] Tap su input ricerca → focus si apre in <300ms
- [ ] Tap sulla mappa → focus si apre (con overlay GPS visibile, prima dell'init)
- [ ] Tap su "Vicino a me" → focus si apre + GPS si attiva + radius slot appare
- [ ] Tap X in alto a destra → focus si chiude, pagina torna alla posizione precedente
- [ ] Swipe giù del grabber oltre il 20% → focus si chiude
- [ ] Tastiera Esc (con Bluetooth keyboard su iPad) → focus si chiude

### B. Scroll / gesture (il bug principale)
- [ ] Sheet a `mid`: drag verticale sul GRABBER muove il sheet
- [ ] Sheet a `full`: scroll dentro la LISTA scorre i risultati, NON muove il sheet
- [ ] Mappa visibile sopra il sheet: pan/zoom funzionano senza triggerare drag sheet
- [ ] Nessun pull-to-refresh accidentale in overscroll lista

### C. iOS viewport dinamica
- [ ] Scroll dentro la lista fa comparire/scomparire barra Safari: il sheet NON salta
- [ ] Sheet a full occupa tutta l'altezza disponibile anche a barra Safari compressa

### D. Keyboard
- [ ] Tap su input: tastiera appare, sheet rimane visibile sopra
- [ ] Dismiss keyboard: sheet torna alla posizione prevista (no salti)
- [ ] Nessun zoom accidentale su iOS al focus input

### E. Pin click
- [ ] Sheet a full, tap su pin visibile nella mappa superiore → sheet scende a mid
- [ ] Card corrispondente scrolla in vista con highlight pulsante

### F. Interazione mappa
- [ ] Pinch zoom sulla mappa funziona
- [ ] Pan mappa funziona
- [ ] Il pinch NON zoom-a la pagina HTML (safety check)

### G. Stato e dati
- [ ] Chiudendo e riaprendo la focus: query, filtri, GPS restano (non resettano)
- [ ] Tap su X piccola (clear) dell'input: resetta SOLO la query
- [ ] I risultati mostrano le stesse card di prima della focus mode (stessi dati)

### H. Accessibilità
- [ ] Screen reader (VoiceOver iOS): annuncia "Ricerca stazioni, finestra di dialogo" all'apertura
- [ ] Navigazione Tab da tastiera resta dentro la focus (focus trap)
- [ ] prefers-reduced-motion: nessuna transizione animata visibile

### I. Regressioni
- [ ] La home fuori dalla focus funziona come prima (no layout rotti)
- [ ] Dark/light mode: la focus ha contrasto corretto in entrambe
- [ ] Ricerca testuale: digitare in input aggiorna i risultati dentro lo sheet
- [ ] Gmail app in-webview / Instagram in-webview: apertura/chiusura funzionano

## Priorità difetti
Segnalare i bug a Giuseppe prima del deploy se:
- Il sheet "salta" durante scroll (CRITICO)
- La mappa perde interattività dopo apertura (CRITICO)
- La X non chiude dopo qualche apertura/chiusura (CRITICO)
- Artefatti grafici in dark mode (MEDIO)
- Animazioni poco fluide su Android mid-range (BASSO)
