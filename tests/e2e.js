#!/usr/bin/env node
/* Playwright E2E tests per la feature GPS + Mappa di Radar Benzina.
   Server assunto su http://localhost:8765. */

const { chromium } = require('playwright');

const BASE = 'http://localhost:8765';
const CATANIA = { latitude: 37.5079, longitude: 15.0830 }; // centro città
const ROME    = { latitude: 41.9028, longitude: 12.4964 }; // fuori Sicilia

const results = [];
function record(name, ok, extra) {
  results.push({ name, ok, extra });
  const tag = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m';
  console.log(`${tag} ${name}${extra ? '  — ' + extra : ''}`);
}
function assert(cond, name, extra) {
  record(name, !!cond, extra);
  if (!cond) throw new Error('FAIL: ' + name + (extra ? ' (' + extra + ')' : ''));
}

async function pageFor(browser, { geo, permissions = [], viewport, userAgent, isMobile } = {}) {
  const context = await browser.newContext({
    viewport: viewport || { width: 1200, height: 900 },
    ...(userAgent ? { userAgent } : {}),
    ...(isMobile ? { isMobile: true, hasTouch: true } : {}),
    ...(geo ? { geolocation: geo } : {}),
    permissions
  });
  const page = await context.newPage();
  const jsErrors = [];
  page.on('pageerror', (e) => jsErrors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') jsErrors.push('[console] ' + msg.text());
  });
  return { page, context, jsErrors };
}

const IPHONE_12 = { width: 390, height: 844 };
const PIXEL_5 = { width: 393, height: 851 };
const IPHONE_SE = { width: 375, height: 667 };

async function waitResults(page, timeout = 8000) {
  // attende che GPS mode abbia renderizzato (sr-item oppure sr-empty)
  await page.waitForFunction(() => {
    const sr = document.getElementById('searchResults');
    return sr && (sr.querySelector('.sr-item') || sr.querySelector('.sr-empty'));
  }, { timeout });
}

async function run() {
  const browser = await chromium.launch({ headless: true });

  // ── TEST 1: page load & no JS errors ──────────────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const gpsBtnVisible = await page.locator('#gpsBtn').isVisible();
    const mapContainerVisible = await page.locator('#stationMap').isVisible();
    const bothControlsPresent = await page.evaluate(() => {
      return !!(document.getElementById('gpsBtn') && document.getElementById('soloAffidabili'));
    });
    assert(jsErrors.length === 0, 'TEST 1: nessun errore JS all\'avvio', jsErrors.join(' | '));
    assert(gpsBtnVisible, 'TEST 1: GPS button visibile');
    assert(mapContainerVisible, 'TEST 1: container mappa visibile');
    assert(bothControlsPresent, 'TEST 1: GPS button e toggle Solo Affidabili presenti nel DOM');
    const leafletReady = await page.evaluate(() => typeof window.L === 'object' && !!window.RadarMap);
    assert(leafletReady, 'TEST 1: Leaflet + RadarMap inizializzati');
    await context.close();
  }

  // ── TEST 2: permesso negato → messaggio friendly, no crash ────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { /* no permission */ });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('#gpsBtn');
    await page.waitForTimeout(1500);
    const resultsHtml = await page.locator('#searchResults').innerHTML();
    const btnActive = await page.locator('#gpsBtn.active').count();
    const sliderHidden = await page.locator('#gpsRadius').evaluate(el => el.hidden);
    assert(jsErrors.length === 0, 'TEST 2: nessun errore JS con permesso negato', jsErrors.join(' | '));
    assert(resultsHtml.toLowerCase().includes('posizione') || resultsHtml.toLowerCase().includes('negato'), 'TEST 2: messaggio permesso negato mostrato');
    assert(btnActive === 0, 'TEST 2: pulsante NON active in caso di errore');
    assert(sliderHidden, 'TEST 2: slider radius resta nascosto');
    await context.close();
  }

  // ── TEST 3: permesso accordato + pos. Catania → modalità GPS attiva ──
  {
    const { page, context, jsErrors } = await pageFor(browser, {
      geo: CATANIA, permissions: ['geolocation']
    });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('#gpsBtn');
    await waitResults(page);
    await page.waitForTimeout(300); // stabilize map render

    const btnActive = await page.locator('#gpsBtn.active').count();
    const sliderVisible = await page.locator('#gpsRadius').evaluate(el => !el.hidden);
    const radiusLabel = await page.locator('#gpsRadiusValue').innerText();
    const srItems = await page.locator('.sr-item').count();
    const countText = await page.locator('.sr-count').innerText().catch(() => '');

    const mapState = await page.evaluate(() => {
      const layers = [];
      const root = document.querySelector('#stationMap');
      // Count SVG circles (station circleMarkers) and detect user marker
      const circles = root ? (root.querySelectorAll('svg path').length + root.querySelectorAll('.mp-mkr-wrap').length) : 0;
      const userPin = root ? root.querySelectorAll('.user-marker').length : 0;
      return { circles, userPin };
    });
    const overlayHidden = await page.locator('#mapOverlay.hidden').count();

    assert(jsErrors.length === 0, 'TEST 3: nessun errore JS', jsErrors.join(' | '));
    assert(btnActive === 1, 'TEST 3: pulsante GPS attivo');
    assert(sliderVisible, 'TEST 3: slider radius visibile');
    assert(/^5\s*km$/i.test(radiusLabel.trim()), 'TEST 3: raggio default = 5 km', 'got ' + radiusLabel);
    assert(srItems > 0, 'TEST 3: almeno una stazione in lista', 'count ' + srItems);
    assert(countText.includes('km') || countText.includes('stazion'), 'TEST 3: header conteggio mostrato');
    assert(mapState.userPin === 1, 'TEST 3: marker utente presente sulla mappa');
    assert(mapState.circles > 0, 'TEST 3: marker stazioni renderizzati sulla mappa', 'circles=' + mapState.circles);
    assert(overlayHidden === 1, 'TEST 3: overlay "attiva GPS" nascosto');

    // ── TEST 4: slider cambio raggio → lista e mappa si aggiornano ──
    const beforeCount = srItems;
    const beforeCircles = mapState.circles;
    await page.locator('#gpsRadiusSlider').evaluate((slider) => {
      slider.value = '3';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const after3kmLabel = await page.locator('#gpsRadiusValue').innerText();
    const after3kmItems = await page.locator('.sr-item').count();
    const after3kmMap = await page.evaluate(() => document.querySelectorAll('#stationMap svg path').length);
    assert(/^3\s*km$/i.test(after3kmLabel.trim()), 'TEST 4: label raggio aggiornato a 3', 'got ' + after3kmLabel);
    assert(after3kmItems <= beforeCount, 'TEST 4: lista ridotta a raggio più piccolo (o uguale)');
    assert(after3kmMap <= beforeCircles + 1, 'TEST 4: mappa ridotta a raggio più piccolo');

    await page.locator('#gpsRadiusSlider').evaluate((slider) => {
      slider.value = '25';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const after25kmItems = await page.locator('.sr-item').count();
    const after25kmLabel = await page.locator('#gpsRadiusValue').innerText();
    assert(/^25\s*km$/i.test(after25kmLabel.trim()), 'TEST 4: label raggio aggiornato a 25', 'got ' + after25kmLabel);
    assert(after25kmItems >= after3kmItems, 'TEST 4: lista più grande a 25 km');

    // ── TEST 5: filtro carburante preserva modalità GPS ──
    await page.locator('#settingsFuelGroup input[value="benzina"]').evaluate((el) => {
      el.checked = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(250);
    const gpsStillActive = await page.locator('#gpsBtn.active').count();
    const onlyBenzina = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('.sr-item .sr-pill'));
      return items.every(p => p.classList.contains('sr-pill-b'));
    });
    assert(gpsStillActive === 1, 'TEST 5: GPS mode preservata dopo cambio filtro');
    assert(onlyBenzina, 'TEST 5: solo risultati benzina dopo filtro');

    // reset al tab "Tutti" per test successivi
    await page.locator('#settingsFuelGroup input[value="all"]').evaluate((el) => {
      el.checked = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(250);

    // ── TEST 6: presenza badge distanza nelle card ──
    const hasDistBadge = await page.evaluate(() => !!document.querySelector('.sr-item .sr-dist'));
    assert(hasDistBadge, 'TEST 6: badge distanza (.sr-dist) presente nelle card');

    // ── TEST 7: ordinamento per distanza crescente ──
    const distances = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('.sr-item .sr-dist')).map(el => el.textContent.trim());
    });
    const parseDist = s => {
      const m = s.match(/([\d.]+)\s*(m|km)/i);
      if (!m) return Infinity;
      return m[2].toLowerCase() === 'm' ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
    };
    const nums = distances.map(parseDist);
    const sorted = nums.every((v, i) => i === 0 || v >= nums[i - 1] - 0.01);
    assert(sorted, 'TEST 7: distanze ordinate crescenti', 'dists=' + distances.slice(0, 5).join(', '));

    // ── TEST 8: chiusura GPS mode ──
    await page.click('#gpsRadiusClose');
    await page.waitForTimeout(300);
    const closedActive = await page.locator('#gpsBtn.active').count();
    const closedSliderHidden = await page.locator('#gpsRadius').evaluate(el => el.hidden);
    const overlayBack = await page.locator('#mapOverlay:not(.hidden)').count();
    assert(closedActive === 0, 'TEST 8: GPS button NON attivo dopo chiusura');
    assert(closedSliderHidden, 'TEST 8: slider radius nascosto dopo chiusura');
    assert(overlayBack === 1, 'TEST 8: overlay mappa tornato visibile');

    assert(jsErrors.length === 0, 'TEST 8 (cumulativo): nessun errore JS nell\'intero flusso GPS', jsErrors.join(' | '));
    await context.close();
  }

  // ── TEST 9: posizione fuori Sicilia → messaggio dedicato ─────────
  {
    const { page, context, jsErrors } = await pageFor(browser, {
      geo: ROME, permissions: ['geolocation']
    });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.click('#gpsBtn');
    await page.waitForTimeout(1500);
    const msg = await page.locator('#searchResults').innerText();
    assert(jsErrors.length === 0, 'TEST 9: nessun errore JS fuori Sicilia', jsErrors.join(' | '));
    assert(/sicilia/i.test(msg), 'TEST 9: messaggio "fuori dalla Sicilia" mostrato');
    await context.close();
  }

  // ── TEST 10: ricerca testuale → mappa mostra risultati ────────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.evaluate((val) => {
      const el = document.getElementById('searchInput');
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, 'Catania');
    await page.waitForFunction(() => document.querySelectorAll('.sr-item').length > 0, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    const srItems = await page.locator('.sr-item').count();
    const debug = await page.evaluate(() => ({
      inputVal: document.getElementById('searchInput')?.value,
      resultsHTML: (document.getElementById('searchResults')?.innerHTML || '').slice(0, 120),
      siciliaLoaded: !!window.siciliaData
    }));
    const mapCircles = await page.evaluate(() => document.querySelectorAll('#stationMap .mp-mkr-wrap, #stationMap svg path').length);
    const overlayHidden = await page.locator('#mapOverlay.hidden').count();
    assert(jsErrors.length === 0, 'TEST 10: nessun errore JS con ricerca testuale', jsErrors.join(' | '));
    assert(srItems > 0, 'TEST 10: risultati ricerca testuale presenti', JSON.stringify(debug));
    assert(mapCircles > 0, 'TEST 10: mappa popolata con marker per ricerca "Catania"');
    assert(overlayHidden === 1, 'TEST 10: overlay mappa nascosto durante ricerca');

    // clear → overlay riappare
    await page.click('#searchClear');
    await page.waitForTimeout(400);
    const afterClearOverlay = await page.locator('#mapOverlay:not(.hidden)').count();
    assert(afterClearOverlay === 1, 'TEST 10: overlay mappa torna visibile dopo clear');
    await context.close();
  }

  // ════════════════════════════════════════════════════════════════
  // MOBILE TESTS — iPhone 12 (390x844) e iPhone SE (375x667)
  // ════════════════════════════════════════════════════════════════

  for (const [label, vp] of [['iPhone 12', IPHONE_12], ['iPhone SE', IPHONE_SE]]) {
    // ── TEST M1: no overflow orizzontale, toolbar accessibile ──
    {
      const { page, context, jsErrors } = await pageFor(browser, { viewport: vp, isMobile: true });
      await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);

      const overflow = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        winW: document.documentElement.clientWidth
      }));
      assert(overflow.docW <= overflow.winW + 2, `MOBILE ${label}: nessun overflow orizzontale`, `doc=${overflow.docW}, win=${overflow.winW}`);

      const gpsBox = await page.locator('#gpsBtn').boundingBox();
      const togglePresent = await page.locator('#soloAffidabili').count();
      assert(gpsBox && gpsBox.height >= 30, `MOBILE ${label}: GPS button touch-size ragionevole`, gpsBox ? `h=${gpsBox.height}` : 'missing');
      assert(togglePresent === 1 && gpsBox, `MOBILE ${label}: UI ha sia GPS che toggle affidabili`);

      // Map container dentro viewport width
      const mapBox = await page.locator('#stationMap').boundingBox();
      assert(mapBox && mapBox.width <= vp.width, `MOBILE ${label}: mappa rispetta la larghezza viewport`, mapBox ? `mapW=${mapBox.width}` : 'missing');
      assert(mapBox && mapBox.height >= 200, `MOBILE ${label}: mappa ha altezza utile (>=200px)`, mapBox ? `h=${mapBox.height}` : 'missing');

      assert(jsErrors.length === 0, `MOBILE ${label}: nessun errore JS`, jsErrors.join(' | '));
      await context.close();
    }

    // ── TEST M2: flow GPS completo su mobile ──
    {
      const { page, context, jsErrors } = await pageFor(browser, {
        viewport: vp, isMobile: true,
        geo: CATANIA, permissions: ['geolocation']
      });
      await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);

      await page.locator('#gpsBtn').tap();
      await waitResults(page);
      await page.waitForTimeout(400);

      const btnActive = await page.locator('#gpsBtn.active').count();
      const sliderVisible = await page.locator('#gpsRadius').evaluate(el => !el.hidden);
      const srItems = await page.locator('.sr-item').count();

      assert(btnActive === 1, `MOBILE ${label} GPS: pulsante attivo dopo tap`);
      assert(sliderVisible, `MOBILE ${label} GPS: slider radius visibile`);
      assert(srItems > 0, `MOBILE ${label} GPS: stazioni renderizzate`, `count=${srItems}`);

      // slider touch-size check
      const sliderBox = await page.locator('#gpsRadiusSlider').boundingBox();
      assert(sliderBox && sliderBox.width > 150, `MOBILE ${label} GPS: slider largo abbastanza per touch`);

      // Marker mappa (divIcon .mp-mkr-wrap)
      const mapCircles = await page.evaluate(() => document.querySelectorAll('#stationMap .mp-mkr-wrap, #stationMap svg path').length);
      const userPin = await page.locator('.user-marker').count();
      assert(mapCircles > 0, `MOBILE ${label} GPS: marker sulla mappa`, `circles=${mapCircles}`);
      assert(userPin === 1, `MOBILE ${label} GPS: marker utente presente`);

      // No overflow dopo aver attivato tutto
      const overflow = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        winW: document.documentElement.clientWidth
      }));
      assert(overflow.docW <= overflow.winW + 2, `MOBILE ${label} GPS: nessun overflow orizzontale con UI attiva`, `doc=${overflow.docW}, win=${overflow.winW}`);

      // close button size on mobile
      const closeBox = await page.locator('#gpsRadiusClose').boundingBox();
      assert(closeBox && closeBox.height >= 30, `MOBILE ${label} GPS: close button touch-friendly`, closeBox ? `h=${closeBox.height}` : 'missing');

      assert(jsErrors.length === 0, `MOBILE ${label} GPS: nessun errore JS in flow completo`, jsErrors.join(' | '));
      await context.close();
    }
  }

  // ── TEST FOCUS 1: apertura da input click ──────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(300);
    const focusOpen = await page.evaluate(() => document.getElementById('searchFocus').classList.contains('is-open'));
    assert(focusOpen, 'FOCUS 1: tap su input apre la focus mode');
    assert(jsErrors.length === 0, 'FOCUS 1: nessun errore JS', jsErrors.join(' | '));
    await context.close();
  }

  // ── TEST FOCUS 2: X chiude la focus ────────────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(300);
    await page.locator('#sfCloseBtn').click();
    await page.waitForTimeout(300);
    const focusClosed = await page.evaluate(() => document.getElementById('searchFocus').hidden === true);
    assert(focusClosed, 'FOCUS 2: click su X chiude la focus mode');
    assert(jsErrors.length === 0, 'FOCUS 2: nessun errore JS', jsErrors.join(' | '));
    await context.close();
  }

  // ── TEST FOCUS 3: Esc chiude la focus ──────────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const focusClosed = await page.evaluate(() => document.getElementById('searchFocus').hidden === true);
    assert(focusClosed, 'FOCUS 3: Esc chiude la focus mode');
    await context.close();
  }

  // ── TEST FOCUS 4: scroll lock body durante focus aperta ────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.evaluate(() => window.scrollTo(0, 400));
    await page.waitForTimeout(200);
    const preScroll = await page.evaluate(() => window.scrollY);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(300);
    const bodyLocked = await page.evaluate(() => document.body.classList.contains('sf-lock'));
    assert(bodyLocked, 'FOCUS 4: body ha classe sf-lock durante focus');
    await page.locator('#sfCloseBtn').click();
    await page.waitForTimeout(300);
    const postScroll = await page.evaluate(() => window.scrollY);
    assert(postScroll > 50, 'FOCUS 4: scrollY ripristinato alla chiusura (non resettato a 0)', `pre=${preScroll} post=${postScroll}`);
    await context.close();
  }

  // ── TEST FOCUS 5: Leaflet disponibile dentro la focus ──────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(500);
    const mapInFocus = await page.evaluate(() => {
      const map = document.getElementById('stationMap');
      const focus = document.getElementById('searchFocus');
      return focus && map && focus.contains(map);
    });
    assert(mapInFocus, 'FOCUS 5: stationMap presente dentro #searchFocus dopo apertura');
    await context.close();
  }

  // ── TEST FOCUS 6: sheet default collapsed ────────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser, { viewport: IPHONE_12, isMobile: true });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.locator('#searchInput').click();
    await page.waitForTimeout(500);
    const sheetState = await page.evaluate(() => document.getElementById('sfSheet').dataset.state);
    assert(sheetState === 'collapsed', 'FOCUS 6: sheet default a collapsed', sheetState);
    await context.close();
  }

  // ════════════════════════════════════════════════════════════════
  // CLASSIFICA PAGE TESTS
  // ════════════════════════════════════════════════════════════════

  // ── TEST CL1: classifica.html carica senza errori ────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/classifica.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    assert(jsErrors.length === 0, 'CL1: nessun errore JS su /classifica.html', jsErrors.join(' | '));
    const tabsPresent = await page.evaluate(() =>
      document.querySelectorAll('.ccp-btn').length === 2
    );
    assert(tabsPresent, 'CL1: due tab carburante presenti');
    const benzTab = await page.locator('.ccp-btn[data-fuel="benzina"]');
    const isActive = await benzTab.evaluate(el => el.classList.contains('active'));
    assert(isActive, 'CL1: tab benzina attivo di default');
    const navActive = await page.evaluate(() => {
      const a = document.querySelector('.nav-active');
      return a ? a.getAttribute('href') : '';
    });
    assert(navActive && navActive.includes('classifica'), 'CL1: nav-active punta a classifica');
    await context.close();
  }

  // ── TEST CL2: zone cards renderizzate dopo caricamento dati ──────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/classifica.html', { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelectorAll('#classificaZones .cl-zone-card').length > 0,
      { timeout: 10000 }
    ).catch(() => {});
    const cardCount = await page.locator('#classificaZones .cl-zone-card').count();
    assert(cardCount > 0, 'CL2: almeno una zone card renderizzata', 'count=' + cardCount);
    const dateText = await page.locator('#classificaDate').innerText().catch(() => '');
    assert(dateText && dateText !== '—', 'CL2: data aggiornamento popolata', 'got=' + dateText);
    assert(jsErrors.length === 0, 'CL2: nessun errore JS dopo render zone', jsErrors.join(' | '));
    await context.close();
  }

  // ── TEST CL3: switch tab gasolio aggiorna le card ─────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/classifica.html', { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => document.querySelectorAll('#classificaZones .cl-zone-card').length > 0,
      { timeout: 10000 }
    ).catch(() => {});
    const benzCards = await page.locator('#classificaZones .cl-zone-card').count();
    await page.locator('.ccp-btn[data-fuel="gasolio"]').click();
    await page.waitForTimeout(400);
    const gasActive = await page.evaluate(() => {
      const t = document.querySelector('.ccp-btn[data-fuel="gasolio"]');
      return t && t.classList.contains('active') && t.getAttribute('aria-selected') === 'true';
    });
    const gasCards = await page.locator('#classificaZones .cl-zone-card').count();
    assert(gasActive, 'CL3: tab gasolio attivo dopo click');
    assert(gasCards > 0, 'CL3: zone card renderizzate per gasolio', 'count=' + gasCards);
    assert(gasCards === benzCards, 'CL3: stesso numero di zone per entrambi i carburanti');
    assert(jsErrors.length === 0, 'CL3: nessun errore JS durante switch tab', jsErrors.join(' | '));
    await context.close();
  }

  // ════════════════════════════════════════════════════════════════
  // TREND PAGE TESTS
  // ════════════════════════════════════════════════════════════════

  // ── TEST TR1: trend.html carica senza errori ──────────────────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/trend.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    assert(jsErrors.length === 0, 'TR1: nessun errore JS su /trend.html', jsErrors.join(' | '));
    const canvasExists = await page.locator('#trendChart').count();
    assert(canvasExists === 1, 'TR1: canvas #trendChart presente');
    const chartWrapVisible = await page.locator('#chartContainerWrap').isVisible();
    assert(chartWrapVisible, 'TR1: chart container visibile');
    const navActive = await page.evaluate(() => {
      const a = document.querySelector('.nav-active');
      return a ? a.getAttribute('href') : '';
    });
    assert(navActive && navActive.includes('trend'), 'TR1: nav-active punta a trend');
    await context.close();
  }

  // ── TEST TR2: grafico renderizzato dopo caricamento dati ─────────
  {
    const { page, context, jsErrors } = await pageFor(browser);
    await page.goto(BASE + '/trend.html', { waitUntil: 'networkidle' });
    await page.waitForFunction(
      () => {
        const el = document.getElementById('trendDelta');
        return el && el.textContent.trim().length > 0;
      },
      { timeout: 10000 }
    ).catch(() => {});
    const deltaText = await page.locator('#trendDelta').innerText().catch(() => '');
    assert(deltaText.length > 0, 'TR2: trendDelta popolato dopo caricamento', 'got=' + deltaText);
    const legendItems = await page.locator('#chartLegend > span').count();
    assert(legendItems >= 2, 'TR2: legenda con almeno 2 voci (benzina + gasolio)', 'count=' + legendItems);
    assert(jsErrors.length === 0, 'TR2: nessun errore JS dopo render grafico', jsErrors.join(' | '));
    await context.close();
  }

  // ── TEST APP1: i vecchi link /#newsletter portano alla guida app ──
  {
    const { page, context } = await pageFor(browser);
    await page.goto(BASE + '/index.html#newsletter', { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('faq-pwa').open, { timeout: 5000 }).catch(() => {});
    const st = await page.evaluate(() => location.hash + ' ' + document.getElementById('faq-pwa').open);
    assert(st === '#faq-pwa true', 'APP1: /#newsletter apre #faq-pwa', 'got=' + st);
    await context.close();
  }

  // ── TEST APP2: pulsante "Installa l'app", nessun banner automatico ─
  {
    const { page, context } = await pageFor(browser);
    await page.goto(BASE + '/index.html', { waitUntil: 'load' });
    const quiet = await page.evaluate(async () => {
      const ev = new Event('beforeinstallprompt', { cancelable: true });
      window.__prompts = 0;
      ev.prompt = () => { window.__prompts++; };
      const before = document.body.children.length;
      window.dispatchEvent(ev);
      await new Promise((r) => setTimeout(r, 2500));
      return ev.defaultPrevented && window.__prompts === 0 && document.body.children.length === before;
    });
    assert(quiet, 'APP2: beforeinstallprompt trattenuto senza mostrare nulla');
    await page.locator('#heroAppBtn').click();
    const prompts = await page.evaluate(() => window.__prompts);
    assert(prompts === 1, 'APP2: il pulsante apre il prompt nativo', 'prompts=' + prompts);
    await page.locator('#heroAppBtn').click();
    await page.waitForFunction(() => document.getElementById('faq-pwa').open, { timeout: 5000 }).catch(() => {});
    const faqOpen = await page.evaluate(() => document.getElementById('faq-pwa').open);
    assert(faqOpen, 'APP2: senza prompt nativo si apre la guida #faq-pwa');
    await context.close();
  }

  await browser.close();

  // ── Report ────────────────────────────────────────────────────────
  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;
  console.log('\n────────────────────────────────────');
  console.log(`\x1b[1mTotal:\x1b[0m ${results.length}  \x1b[32mPass:\x1b[0m ${passed}  \x1b[31mFail:\x1b[0m ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('\n\x1b[31mUNCAUGHT:\x1b[0m', err.message);
  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length + 1;
  console.log('\n────────────────────────────────────');
  console.log(`\x1b[1mTotal:\x1b[0m ${results.length + 1}  \x1b[32mPass:\x1b[0m ${passed}  \x1b[31mFail:\x1b[0m ${failed}`);
  process.exit(1);
});
