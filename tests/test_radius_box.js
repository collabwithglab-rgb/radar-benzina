#!/usr/bin/env node
/* Verifica radius box dopo fix 9c8db3b:
 * 1. Apre focus mode
 * 2. Attiva GPS simulato (Catania)
 * 3. Clicca ogni chip (3,5,10,20 km) → verifica gpsRadiusKm cambia
 * 4. Clicca su SFONDO del box (label "Raggio", non un chip) → verifica nessun reset
 * 5. Verifica che gpsMode resta true e nessun handler globale si attiva
 */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8892';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();

  let fails = 0;
  function check(name, cond) {
    console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name);
    if (!cond) fails++;
  }

  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(800);

  // 1. Apri focus mode
  await page.locator('#searchInput').click();
  await page.waitForTimeout(400);
  const focusOpen = await page.evaluate(() =>
    document.getElementById('searchFocus')?.classList.contains('is-open')
  );
  check('focus mode aperta', focusOpen);

  // 2. GPS simulato via "catania" + Enter
  await page.locator('#searchInput').fill('catania');
  await page.waitForTimeout(400);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);

  const s0 = await page.evaluate(() => ({
    gpsMode, gpsSimulated, gpsRadiusKm,
    radiusVisible: !document.getElementById('gpsRadius')?.hidden,
    slotVisible:   !document.getElementById('sfRadiusSlot')?.hidden,
  }));
  check('GPS simulato attivo', s0.gpsMode === true && s0.gpsSimulated === true);
  check('Box raggio visibile', s0.radiusVisible && s0.slotVisible);

  // 3. Test ogni chip
  for (const km of [3, 5, 10, 25]) {
    await page.locator('.chip-r[data-km="' + km + '"]').click();
    await page.waitForTimeout(600);
    const v = await page.evaluate(() => ({
      gpsRadiusKm,
      gpsMode,
      gpsSimulated,
      label: document.getElementById('gpsRadiusValue')?.textContent,
    }));
    check('chip ' + km + 'km → gpsRadiusKm=' + km, v.gpsRadiusKm === km);
    check('chip ' + km + 'km → label=' + km + ' km', v.label === km + ' km');
    check('chip ' + km + 'km → GPS resta attivo (no reset)', v.gpsMode && v.gpsSimulated);
  }

  // 4. Click su SFONDO del box (label "Raggio", non su chip)
  // Riporta a 5km prima per avere baseline
  await page.locator('.chip-r[data-km="5"]').click();
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => ({
    gpsMode, gpsSimulated, gpsRadiusKm,
    settingsOpen: !document.getElementById('settingsPanel')?.hidden,
  }));

  // Click sullo SFONDO del .gps-radius box (padding/gap, non un elemento interattivo)
  // Usiamo coordinate calcolate per cliccare in zone sicure
  const boxRect = await page.locator('#gpsRadius').boundingBox();
  const closeRect = await page.locator('#gpsRadiusClose').boundingBox();
  console.log('  → boxRect:', boxRect);
  console.log('  → closeRect:', closeRect);
  await page.screenshot({ path: '/tmp/radius_layout.png', clip: {
    x: Math.max(0, boxRect.x - 20), y: Math.max(0, boxRect.y - 20),
    width: Math.min(boxRect.width + 40, 800),
    height: Math.min(boxRect.height + 40, 400)
  }});
  if (boxRect) {
    // 1. Pixel top-left del padding box
    const ptTL = { x: boxRect.x + 2, y: boxRect.y + 2 };
    const stackTL = await page.evaluate(({x, y}) =>
      document.elementsFromPoint(x, y).slice(0, 5).map(el =>
        el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ').slice(0,2).join('.') : '')
      ), ptTL);
    console.log('  → stack top-left @', ptTL.x, ptTL.y, ':', stackTL);
    await page.mouse.click(ptTL.x, ptTL.y);
    await page.waitForTimeout(400);
    let after = await page.evaluate(() => ({
      gpsMode, gpsSimulated, gpsRadiusKm,
      focusOpen: document.getElementById('searchFocus')?.classList.contains('is-open'),
    }));
    check('click padding top-left box → gpsRadiusKm invariato', after.gpsRadiusKm === before.gpsRadiusKm);
    check('click padding top-left box → GPS resta attivo', after.gpsMode && after.gpsSimulated);
    check('click padding top-left box → focus mode resta aperta', after.focusOpen);

    // Re-attiva GPS se si è disattivato per testare il prossimo caso
    if (!(await page.evaluate(() => gpsMode))) {
      await page.locator('#searchInput').fill('catania');
      await page.waitForTimeout(300);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(2000);
    }
    // 2. Pixel sul bordo destro del padding
    const ptR = { x: boxRect.x + boxRect.width - 2, y: boxRect.y + boxRect.height / 2 };
    const stackR = await page.evaluate(({x, y}) =>
      document.elementsFromPoint(x, y).slice(0, 5).map(el =>
        el.tagName + (el.id ? '#' + el.id : '') + (el.className ? '.' + String(el.className).split(' ').slice(0,2).join('.') : '')
      ), ptR);
    console.log('  → stack right @', ptR.x, ptR.y, ':', stackR);
    await page.mouse.click(ptR.x, ptR.y);
    await page.waitForTimeout(400);
    after = await page.evaluate(() => ({ gpsMode, gpsSimulated, gpsRadiusKm }));
    check('click padding right box → GPS resta attivo', after.gpsMode && after.gpsSimulated);

    // 3. Pixel sul bordo bottom-left (sotto il contenuto della singola row)
    // Il box è alto ~48px ma il contenuto è una singola row; bordi alto/basso = padding sfondo
    const ptBL = { x: boxRect.x + 3, y: boxRect.y + boxRect.height - 3 };
    await page.mouse.click(ptBL.x, ptBL.y);
    await page.waitForTimeout(400);
    after = await page.evaluate(() => ({ gpsMode, gpsSimulated, gpsRadiusKm }));
    check('click bottom-left padding → gpsRadiusKm invariato', after.gpsRadiusKm === before.gpsRadiusKm);
    check('click bottom-left padding → GPS resta attivo', after.gpsMode && after.gpsSimulated);
  }

  console.log('\n=== RISULTATO ===');
  console.log(fails === 0 ? 'TUTTI I TEST PASSATI ✓' : (fails + ' FAIL ✗'));
  await browser.close();
  process.exit(fails === 0 ? 0 : 1);
})();
