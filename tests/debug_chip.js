#!/usr/bin/env node
/* Test specifico: verifica chip-r button behavior in GPS simulato */
const { chromium } = require('playwright');
const BASE = 'http://localhost:8891';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await context.newPage();

  // Collect ALL console messages
  const consoleLogs = [];
  page.on('console', msg => {
    if (msg.text().includes('BUG-TRACE')) {
      consoleLogs.push(msg.text());
    }
  });

  console.log('1. Loading page...');
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  console.log('2. Clicking search input to open Focus Mode...');
  await page.locator('#searchInput').click();
  await page.waitForTimeout(500);

  const focusOpen = await page.evaluate(() => document.getElementById('searchFocus')?.classList.contains('is-open'));
  console.log('   Focus mode open:', focusOpen);

  console.log('3. Typing "catania" and pressing Enter for simulated GPS...');
  await page.locator('#searchInput').fill('catania');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);

  // Check state BEFORE chip click
  const stateBefore = await page.evaluate(() => ({
    gpsMode,
    gpsSimulated,
    gpsRadiusKm,
    searchValue: document.getElementById('searchInput')?.value,
    resultCount: document.querySelectorAll('.sr-item').length,
    radiusLabel: document.getElementById('gpsRadiusValue')?.textContent,
    gpsBtnActive: document.getElementById('gpsBtn')?.classList.contains('active'),
    radiusHidden: document.getElementById('gpsRadius')?.hidden,
    mapOverlayHidden: document.getElementById('mapOverlay')?.classList.contains('hidden'),
    userMarkerCount: document.querySelectorAll('.user-marker').length
  }));
  console.log('\n=== STATE BEFORE CHIP CLICK ===');
  console.log(JSON.stringify(stateBefore, null, 2));

  // Clear any existing console logs
  consoleLogs.length = 0;

  console.log('\n4. Clicking "3 km" chip...');
  await page.locator('.chip-r[data-km="3"]').click();
  await page.waitForTimeout(2000);

  // Check state AFTER chip click
  const stateAfter = await page.evaluate(() => ({
    gpsMode,
    gpsSimulated,
    gpsRadiusKm,
    searchValue: document.getElementById('searchInput')?.value,
    resultCount: document.querySelectorAll('.sr-item').length,
    radiusLabel: document.getElementById('gpsRadiusValue')?.textContent,
    gpsBtnActive: document.getElementById('gpsBtn')?.classList.contains('active'),
    radiusHidden: document.getElementById('gpsRadius')?.hidden,
    mapOverlayHidden: document.getElementById('mapOverlay')?.classList.contains('hidden'),
    userMarkerCount: document.querySelectorAll('.user-marker').length
  }));
  console.log('\n=== STATE AFTER "3 km" CHIP CLICK ===');
  console.log(JSON.stringify(stateAfter, null, 2));

  console.log('\n=== BUG-TRACE CONSOLE LOGS ===');
  if (consoleLogs.length === 0) {
    console.log('   (none — no exitGpsMode or doSearch was called)');
  } else {
    consoleLogs.forEach(l => console.log('   ' + l));
  }

  // Check if gpsMode was lost
  if (!stateAfter.gpsMode) {
    console.log('\n❌ BUG CONFIRMED: gpsMode became false after chip click!');
    console.log('   exitGpsMode was called, causing map reset.');
  } else if (stateAfter.resultCount === 0) {
    console.log('\n❌ BUG: gpsMode is true but results are empty!');
  } else if (stateAfter.radiusLabel !== '3 km') {
    console.log('\n❌ BUG: radius label not updated! Got:', stateAfter.radiusLabel);
  } else {
    console.log('\n✅ Chip click worked correctly on 3km');
  }

  // Now test 25km chip
  consoleLogs.length = 0;
  console.log('\n5. Clicking "25 km" chip...');
  await page.locator('.chip-r[data-km="25"]').click();
  await page.waitForTimeout(2000);

  const stateAfter25 = await page.evaluate(() => ({
    gpsMode,
    gpsSimulated,
    gpsRadiusKm,
    resultCount: document.querySelectorAll('.sr-item').length,
    radiusLabel: document.getElementById('gpsRadiusValue')?.textContent,
    mapOverlayHidden: document.getElementById('mapOverlay')?.classList.contains('hidden')
  }));
  console.log('\n=== STATE AFTER "25 km" CHIP CLICK ===');
  console.log(JSON.stringify(stateAfter25, null, 2));

  if (consoleLogs.length > 0) {
    console.log('\n=== BUG-TRACE LOGS (25km) ===');
    consoleLogs.forEach(l => console.log('   ' + l));
  }

  if (!stateAfter25.gpsMode) {
    console.log('\n❌ BUG CONFIRMED: gpsMode became false after 25km chip click!');
  } else if (stateAfter25.radiusLabel !== '25 km') {
    console.log('\n❌ BUG: radius label not updated to 25km!');
  } else {
    console.log('\n✅ Chip click worked correctly on 25km');
  }

  await browser.close();
})();
