/* chart-trend-engine.js — rendering canvas grafico trend 30gg */

/* ── Trend chart ──
   FIX 1b — trendBezierPath NON chiama più ctx.moveTo internamente, stessa ragione
   di bezierPath in drawSparkline. Ogni chiamante aggiunge ctx.moveTo prima. */
function drawTrendChart(mode) {
  if (!siteData || !siteData.storico || siteData.storico.length < 2) return;
  activeTrendMode = mode;
  const canvas = document.getElementById('trendChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
  ctx.scale(dpr, dpr);

  const w = rect.width, h = rect.height;
  const pad = { top: 28, bottom: 32, left: 48, right: 16 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const fullStorico = siteData.storico;
  const storico = storicoUltimi(fullStorico, activeTrendRange);
  if (storico.length < 2) return;
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const gridColor = isDark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.06)';
  const labelColor = isDark ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.35)';
  const labelColorStrong = isDark ? 'rgba(255,255,255,.5)' : 'rgba(0,0,0,.5)';

  const series = [];
  const showSicilia = mode === 'both' || mode === 'sicilia';
  const showItalia = mode === 'both' || mode === 'italia';

  if (showSicilia) {
    series.push({ key: 'benzina', color: '#22c55e', dash: [], label: 'Benzina Sicilia' });
    series.push({ key: 'gasolio', color: '#3b82f6', dash: [], label: 'Gasolio Sicilia' });
  }
  if (showItalia) {
    series.push({ key: 'naz_benzina', color: isDark ? 'rgba(34,197,94,.7)' : 'rgba(22,163,74,.6)', dash: [5, 3], isItalia: true, label: 'Benzina Italia' });
    series.push({ key: 'naz_gasolio', color: isDark ? 'rgba(59,130,246,.7)' : 'rgba(37,99,235,.6)', dash: [5, 3], isItalia: true, label: 'Gasolio Italia' });
  }

  let allVals = [];
  series.forEach(s => { storico.forEach(d => { if (d[s.key] != null) allVals.push(d[s.key]); }); });
  if (!allVals.length) return;
  const vMin = Math.min(...allVals) - 0.01;
  const vMax = Math.max(...allVals) + 0.01;
  const vRange = vMax - vMin || 0.1;

  const n = storico.length;
  // Posizione per data, non per indice: i giorni senza dati restano visibili come vuoti
  const giorniTot = giorniTra(storico[0].data, storico[n - 1].data) || 1;
  function toX(i) { return pad.left + (giorniTra(storico[0].data, storico[i].data) / giorniTot) * plotW; }
  function toY(v) { return pad.top + plotH - ((v - vMin) / vRange) * plotH; }

  // Save chart meta for crosshair
  trendChartMeta = { storico, series, pad, plotW, plotH, n, vMin, vRange, w, h, toX, toY };

  ctx.clearRect(0, 0, w, h);

  // Grid
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = '10px "JetBrains Mono", "SF Mono", monospace';
  const gridSteps = 5;
  for (let i = 0; i <= gridSteps; i++) {
    const v = vMin + (vRange * i / gridSteps);
    const y = toY(v);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillStyle = labelColor;
    ctx.fillText(v.toFixed(3), pad.left - 6, y);
  }

  // X axis labels
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xFine = toX(n - 1);
  let ultimaX = -Infinity;
  for (let i = 0; i < n - 1; i++) {
    const d = storico[i].data;
    if (toX(i) - ultimaX < plotW / 6 || xFine - toX(i) < 40) continue;
    ultimaX = toX(i);
    const parts = d.split('-');
    ctx.fillStyle = labelColor;
    ctx.fillText(parts.length >= 3 ? parts[2] + '/' + parts[1] : d, toX(i), h - pad.bottom + 8);
  }
  if (n > 1) {
    const lastD = storico[n - 1].data;
    if (lastD) {
      const lp = lastD.split('-');
      ctx.fillStyle = labelColorStrong;
      ctx.fillText(lp.length >= 3 ? lp[2] + '/' + lp[1] : lastD, toX(n - 1), h - pad.bottom + 8);
    }
  }

  // Vuoti di più di 3 giorni: la linea si interrompe
  const VUOTO_MAX = 3;
  for (let i = 1; i < n; i++) {
    const larghezza = toX(i) - toX(i - 1);
    if (giorniTra(storico[i - 1].data, storico[i].data) > VUOTO_MAX && larghezza > 70) {
      ctx.fillStyle = labelColor;
      ctx.fillText('nessun dato', toX(i - 1) + larghezza / 2, pad.top + plotH / 2);
    }
  }

  // trendBezierPath: solo curve, niente moveTo interno
  function trendBezierPath(points) {
    if (points.length < 2) return;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(points.length - 1, i + 2)];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
    }
  }

  series.forEach(s => {
    const pts = [];
    storico.forEach((d, i) => {
      if (d[s.key] != null) pts.push({ x: toX(i), y: toY(d[s.key]), v: d[s.key], idx: i });
    });
    if (!pts.length) return;

    const tratti = [];
    pts.forEach((p, i) => {
      const nuovo = !i || giorniTra(storico[pts[i - 1].idx].data, storico[p.idx].data) > VUOTO_MAX;
      if (nuovo) tratti.push([p]); else tratti[tratti.length - 1].push(p);
    });
    tratti.forEach(pts => {
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, 2, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      return;
    }

    // Fill (solo serie non tratteggiate)
    if (!s.dash.length) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pad.top + plotH);
      ctx.lineTo(pts[0].x, pts[0].y); // pennello su pts[0], bezierPath continua da qui
      trendBezierPath(pts);
      ctx.lineTo(pts[pts.length - 1].x, pad.top + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      const baseColor = s.key === 'benzina' ? '34,197,94' : '59,130,246';
      grad.addColorStop(0, 'rgba(' + baseColor + ',.15)');
      grad.addColorStop(0.6, 'rgba(' + baseColor + ',.04)');
      grad.addColorStop(1, 'rgba(' + baseColor + ',0)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    // Glow stroke (solo serie non tratteggiate)
    if (!s.dash.length) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y); // moveTo esplicito prima di trendBezierPath
      trendBezierPath(pts);
      ctx.setLineDash([]);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 6;
      ctx.globalAlpha = 0.12;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Main stroke
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y); // moveTo esplicito prima di trendBezierPath
    trendBezierPath(pts);
    ctx.setLineDash(s.dash);
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
    });

    if (pts.length) {
      const last = pts[pts.length - 1];
      const dotSize = s.dash.length ? 5 : 7;
      const innerDot = s.dash.length ? 3 : 3.5;
      const centerDot = s.dash.length ? 1.2 : 1.5;
      ctx.beginPath();
      ctx.arc(last.x, last.y, dotSize, 0, Math.PI * 2);
      const gc = s.color;
      const glowRgba = gc.startsWith('#')
        ? 'rgba(' + parseInt(gc.slice(1,3),16) + ',' + parseInt(gc.slice(3,5),16) + ',' + parseInt(gc.slice(5,7),16) + ',.15)'
        : gc.replace(/[\d.]+\)$/, '.15)');
      ctx.fillStyle = glowRgba;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(last.x, last.y, innerDot, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(last.x, last.y, centerDot, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();

      if (s.isItalia && pts.length >= 2) {
        ctx.save();
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.fillStyle = s.color;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(last.v.toFixed(3), last.x - 8, last.y - 6);
        ctx.restore();
      }
    }
  });

  // Legend visibility
  const legend = document.getElementById('chartLegend');
  if (legend) {
    const items = legend.children;
    if (items.length >= 4) {
      items[0].style.display = showSicilia ? '' : 'none';
      items[1].style.display = showItalia ? '' : 'none';
      items[2].style.display = showSicilia ? '' : 'none';
      items[3].style.display = showItalia ? '' : 'none';
    }
  }

  // Chart note
  const chartNote = document.getElementById('chartNote');
  if (chartNote) {
    if (showItalia) {
      const nazCount = storico.filter(d => d.naz_benzina != null || d.naz_gasolio != null).length;
      if (nazCount > 0 && nazCount < storico.length * 0.5) {
        chartNote.style.display = 'block';
        chartNote.textContent = 'I dati della media italiana sono disponibili solo per gli ultimi ' + nazCount + ' giorni. Le linee tratteggiate appaiono nella parte destra del grafico.';
      } else if (nazCount === 0) {
        chartNote.style.display = 'block';
        chartNote.textContent = 'I dati della media italiana non sono ancora disponibili per questo periodo.';
      } else {
        chartNote.style.display = 'none';
      }
    } else {
      chartNote.style.display = 'none';
    }
  }

  // ── Stats summary (redesigned: 2 columns, benzina + gasolio) ──
  var statsEl = document.getElementById('chartStats');
  if (statsEl && showSicilia) {
    var bVals = storico.map(function(d) { return d.benzina; }).filter(function(v) { return v != null; });
    var gVals = storico.map(function(d) { return d.gasolio; }).filter(function(v) { return v != null; });
    var html = '';

    function statCol(label, vals, color) {
      if (vals.length < 2) return '';
      var first = vals[0], last = vals[vals.length - 1];
      var delta = ((last - first) / first * 100);
      var deltaCls = Math.abs(delta) < 0.3 ? 'stat-stable' : (delta > 0 ? 'stat-up' : 'stat-down');
      var sign = delta > 0 ? '+' : '';
      var minV = Math.min.apply(null, vals);
      var maxV = Math.max.apply(null, vals);

      var s = '<div class="chart-stat-col">';
      s += '<div class="chart-stat-col-head" style="color:' + color + '">' + label + '</div>';
      s += '<div class="chart-stat-row"><span class="chart-stat-label">Prezzo attuale</span><span class="chart-stat-value">' + last.toFixed(3) + ' €</span></div>';
      s += '<div class="chart-stat-row"><span class="chart-stat-label">Δ periodo</span><span class="chart-stat-value ' + deltaCls + '">' + sign + delta.toFixed(1) + '%</span></div>';
      s += '<div class="chart-stat-row"><span class="chart-stat-label">Min / Max</span><span class="chart-stat-value chart-stat-range">' + minV.toFixed(3) + ' — ' + maxV.toFixed(3) + '</span></div>';
      s += '</div>';
      return s;
    }

    html = statCol('🟢 Benzina', bVals, 'var(--green)') + statCol('🔵 Gasolio', gVals, 'var(--blue)');
    statsEl.innerHTML = html;
    statsEl.style.display = html ? '' : 'none';
  } else if (statsEl) {
    statsEl.style.display = 'none';
  }

  // ── Trend insight ──
  var insightEl = document.getElementById('trendInsight');
  // Confronto con il dato più recente di almeno 7 giorni fa (massimo 10)
  var oggiRiga = storico[storico.length - 1];
  var rifSettimana = fullStorico.filter(function(r) {
    var g = giorniTra(r.data, oggiRiga.data);
    return g >= 7 && g <= 10;
  }).pop();
  if (insightEl && showSicilia && rifSettimana) {
    var lastB = storico[storico.length - 1].benzina;
    var lastG = storico[storico.length - 1].gasolio;
    var weekAgoB = rifSettimana.benzina;
    var weekAgoG = rifSettimana.gasolio;

    if (lastB != null && weekAgoB != null && lastG != null && weekAgoG != null) {
      var dB = ((lastB - weekAgoB) / weekAgoB * 100);
      var dG = ((lastG - weekAgoG) / weekAgoG * 100);
      var iconEl = document.getElementById('trendInsightIcon');
      var titleEl = document.getElementById('trendInsightTitle');
      var textEl = document.getElementById('trendInsightText');

      var icon, title, text;
      var absB = Math.abs(dB), absG = Math.abs(dG);

      if (absB < 0.3 && absG < 0.3) {
        icon = '⚖️'; title = 'Prezzi stabili';
        text = 'Negli ultimi 7 giorni sia benzina che gasolio sono rimasti sostanzialmente invariati. Nessuna variazione significativa.';
      } else if (dB < -0.3 && dG < -0.3) {
        icon = '📉'; title = 'Entrambi in calo';
        text = 'Buone notizie: benzina ' + dB.toFixed(1) + '% e gasolio ' + dG.toFixed(1) + '% negli ultimi 7 giorni.';
      } else if (dB > 0.3 && dG > 0.3) {
        icon = '📈'; title = 'Entrambi in salita';
        text = 'Attenzione: benzina +' + dB.toFixed(1) + '% e gasolio +' + dG.toFixed(1) + '% negli ultimi 7 giorni.';
      } else if (dB < -0.3) {
        icon = '⛽'; title = 'Benzina in calo';
        text = 'La benzina è scesa del ' + absB.toFixed(1) + '% negli ultimi 7 giorni' + (absG < 0.3 ? ', gasolio stabile.' : ', mentre il gasolio è salito del ' + absG.toFixed(1) + '%.');
      } else if (dG < -0.3) {
        icon = '⛽'; title = 'Gasolio in calo';
        text = 'Il gasolio è sceso del ' + absG.toFixed(1) + '% negli ultimi 7 giorni' + (absB < 0.3 ? ', benzina stabile.' : ', mentre la benzina è salita del ' + absB.toFixed(1) + '%.');
      } else {
        icon = '🔄'; title = 'Andamento misto';
        text = 'Benzina ' + (dB > 0 ? '+' : '') + dB.toFixed(1) + '%, gasolio ' + (dG > 0 ? '+' : '') + dG.toFixed(1) + '% negli ultimi 7 giorni.';
      }

      if (iconEl) iconEl.textContent = icon;
      if (titleEl) titleEl.textContent = title;
      if (textEl) textEl.textContent = text;
      insightEl.style.display = '';
    } else {
      insightEl.style.display = 'none';
    }
  } else if (insightEl) {
    insightEl.style.display = 'none';
  }

  // ── Semaforo del Pieno (Semaforo 2.0) ──
  var semaforoEl = document.getElementById('semaforoPienoContainer');
  var settimana = storicoUltimi(fullStorico, 7);
  if (semaforoEl && showSicilia && settimana.length >= 4) {
    // Pendenza (minimi quadrati) in centesimi al giorno, sulle date reali
    function pendenza(chiave) {
      var righe = settimana.filter(function(r) { return r[chiave] != null; });
      var n = righe.length;
      if (n < 2) return 0;
      var sx = 0, sy = 0, sxy = 0, sxx = 0;
      righe.forEach(function(r) {
        var x = giorniTra(settimana[0].data, r.data), y = r[chiave] * 100;
        sx += x; sy += y; sxy += x * y; sxx += x * x;
      });
      var den = n * sxx - sx * sx;
      return den ? (n * sxy - sx * sy) / den : 0;
    }
    var slopeB = pendenza('benzina');
    var slopeG = pendenza('gasolio');
    var diffThreshold = 0.15; // centesimi al giorno, circa 1 centesimo a settimana
    var isBUp = slopeB > diffThreshold;
    var isBDown = slopeB < -diffThreshold;
    var isGUp = slopeG > diffThreshold;
    var isGDown = slopeG < -diffThreshold;

    var semClass, semIcon, semTitle, semText, semColor, semBg;
    var ctaHtml = '';
    
    if ((isBUp && isGDown) || (isBDown && isGUp)) {
      semClass = 'semaforo-giallo'; semIcon = '🟡'; semTitle = 'Andamento misto'; 
      semColor = 'var(--yellow)'; semBg = 'rgba(234,179,8,0.15)';
      semText = 'I carburanti si muovono in direzioni opposte: ' + 
                (isBUp ? 'la benzina sale' : 'la benzina scende') + ' mentre ' + 
                (isGUp ? 'il gasolio sale' : 'il gasolio scende') + '. Valuta in base al tuo veicolo.';
      ctaHtml = '<a href="/?focus=1" class="semaforo-cta">Controlla i prezzi nella tua zona <span class="cta-arrow">↗</span></a>';
    } else if (isBUp || isGUp) {
      var avgSlope = Math.max(slopeB, slopeG);
      semClass = 'semaforo-verde'; semIcon = '🟢'; semTitle = 'Fai il pieno oggi'; 
      semColor = 'var(--green)'; semBg = 'rgba(34,197,94,0.15)';
      semText = 'Analizzando l\'ultima settimana, il trend è in costante salita (+' + avgSlope.toFixed(1) + ' cent al giorno). Conviene fare rifornimento ora prima di ulteriori rincari.';
      ctaHtml = '<a href="/?focus=1" class="semaforo-cta">Trova il distributore più economico in zona <span class="cta-arrow">↗</span></a>';
    } else if (isBDown || isGDown) {
      var avgSlope = Math.min(slopeB, slopeG);
      semClass = 'semaforo-rosso'; semIcon = '🔴'; semTitle = 'Aspetta a fare il pieno'; 
      semColor = 'var(--red)'; semBg = 'rgba(239,68,68,0.15)';
      semText = 'Il mercato è in discesa costante (' + avgSlope.toFixed(1) + ' cent al giorno). Ti consiglio di mettere 20€ e aspettare per risparmiare sul pieno.';
    } else {
      semClass = 'semaforo-giallo'; semIcon = '⚖️'; semTitle = 'Mercato stabile'; 
      semColor = 'var(--yellow)'; semBg = 'rgba(234,179,8,0.15)';
      semText = 'Analizzando l\'ultima settimana, i prezzi di fondo sono rimasti per lo più invariati. Puoi fare rifornimento in tranquillità.';
      ctaHtml = '<a href="/?focus=1" class="semaforo-cta">Trova il distributore più economico in zona <span class="cta-arrow">↗</span></a>';
    }
    
    semaforoEl.innerHTML = '<div class="semaforo-card ' + semClass + '">' +
      '<div class="semaforo-icon">' + semIcon + '</div>' +
      '<div class="semaforo-content" style="flex: 1; min-width: 0;">' +
        '<div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;">' +
          '<div class="semaforo-title">' + semTitle + '</div>' +
          '<a href="/supporto.html?node=semaforo" style="display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; font-size: 13px; font-weight: 800; text-decoration: none; color: ' + semColor + '; background: ' + semBg + '; flex-shrink: 0; margin-top: -2px; transition: transform 0.2s;" onmouseover="this.style.transform=\\\'scale(1.1)\\\'" onmouseout="this.style.transform=\\\'scale(1)\\\'" title="Scopri come funziona l\\\'algoritmo">?</a>' +
        '</div>' +
        '<div class="semaforo-text">' + semText + '</div>' +
        ctaHtml +
      '</div>' +
    '</div>';
    semaforoEl.style.display = '';
  } else if (semaforoEl) {
    semaforoEl.style.display = 'none';
  }

  // ── Trend compare Sicilia vs Italia (Premium Card) ──
  var compareEl = document.getElementById('trendCompare');
  var compareGrid = document.getElementById('trendCompareGrid');
  if (compareEl && compareGrid && siteData.medie) {
    var m = siteData.medie;
    var hasNaz = m.benzina != null && m.gasolio != null && m.naz_benzina != null && m.naz_gasolio != null;
    if (hasNaz) {
      var diffB = Math.round((m.benzina - m.naz_benzina) * 1000) / 10;
      var diffG = Math.round((m.gasolio - m.naz_gasolio) * 1000) / 10;
      
      var gaugePctB = Math.min(100, Math.abs(diffB) / 10 * 100);
      var gaugePctG = Math.min(100, Math.abs(diffG) / 10 * 100);
      
      var html = '<div class="trend-compare-premium-card">';
      
      // Benzina Row
      var impactB = ((m.benzina - m.naz_benzina) * 50).toFixed(2);
      var impactBText = diffB > 0 ? ('Pieno (50L) più caro di ' + impactB + ' € in Sicilia') : (diffB < 0 ? ('Risparmio di ' + Math.abs(impactB).toFixed(2) + ' € su un pieno (50L)') : 'Nessuna differenza di costo sul pieno (50L)');
      var impactBClass = diffB > 0 ? 'impact-negative' : (diffB < 0 ? 'impact-positive' : 'impact-neutral');
      var impactBIcon = diffB > 0 ? '💸' : (diffB < 0 ? '🎉' : '⚖️');

      html += '<div class="trend-compare-fuel-row benzina">';
      html += '  <div class="trend-compare-fuel-header">';
      html += '    <div class="trend-compare-fuel-title"><span class="fuel-dot bg-green"></span>Benzina</div>';
      html += '  </div>';
      html += '  <div class="trend-compare-fuel-stats">';
      html += '    <div class="trend-compare-fuel-col"><span class="label">Sicilia</span><span class="val">' + m.benzina.toFixed(3) + ' €</span></div>';
      html += '    <div class="trend-compare-fuel-vs">vs</div>';
      html += '    <div class="trend-compare-fuel-col"><span class="label">Italia</span><span class="val">' + m.naz_benzina.toFixed(3) + ' €</span></div>';
      html += '    <div class="trend-compare-fuel-diff-box">';
      html += '      <div class="trend-compare-fuel-diff-val ' + (diffB <= 0 ? 'diff-cheaper' : 'diff-pricier') + '">' + (diffB > 0 ? '+' : '') + diffB.toFixed(1) + ' cent</div>';
      html += '      <div class="trend-compare-fuel-diff-label">' + (diffB <= 0 ? 'Sicilia più economica' : 'Sicilia più cara') + '</div>';
      html += '    </div>';
      html += '  </div>';
      html += '  <div class="trend-compare-gauge"><div class="trend-compare-gauge-fill ' + (diffB <= 0 ? 'gauge-cheaper' : 'gauge-pricier') + '" style="width:' + gaugePctB.toFixed(1) + '%"></div></div>';
      html += '  <div class="trend-impact-box"><div class="trend-impact-icon">' + impactBIcon + '</div><div class="trend-impact-text"><span class="trend-impact-val ' + impactBClass + '">' + impactBText + '</span> rispetto alla media nazionale.</div></div>';
      html += '</div>';

      html += '<div class="trend-compare-fuel-sep"></div>';

      // Gasolio Row
      var impactG = ((m.gasolio - m.naz_gasolio) * 50).toFixed(2);
      var impactGText = diffG > 0 ? ('Pieno (50L) più caro di ' + impactG + ' € in Sicilia') : (diffG < 0 ? ('Risparmio di ' + Math.abs(impactG).toFixed(2) + ' € su un pieno (50L)') : 'Nessuna differenza di costo sul pieno (50L)');
      var impactGClass = diffG > 0 ? 'impact-negative' : (diffG < 0 ? 'impact-positive' : 'impact-neutral');
      var impactGIcon = diffG > 0 ? '💸' : (diffG < 0 ? '🎉' : '⚖️');

      html += '<div class="trend-compare-fuel-row gasolio">';
      html += '  <div class="trend-compare-fuel-header">';
      html += '    <div class="trend-compare-fuel-title"><span class="fuel-dot bg-blue"></span>Gasolio</div>';
      html += '  </div>';
      html += '  <div class="trend-compare-fuel-stats">';
      html += '    <div class="trend-compare-fuel-col"><span class="label">Sicilia</span><span class="val">' + m.gasolio.toFixed(3) + ' €</span></div>';
      html += '    <div class="trend-compare-fuel-vs">vs</div>';
      html += '    <div class="trend-compare-fuel-col"><span class="label">Italia</span><span class="val">' + m.naz_gasolio.toFixed(3) + ' €</span></div>';
      html += '    <div class="trend-compare-fuel-diff-box">';
      html += '      <div class="trend-compare-fuel-diff-val ' + (diffG <= 0 ? 'diff-cheaper' : 'diff-pricier') + '">' + (diffG > 0 ? '+' : '') + diffG.toFixed(1) + ' cent</div>';
      html += '      <div class="trend-compare-fuel-diff-label">' + (diffG <= 0 ? 'Sicilia più economica' : 'Sicilia più cara') + '</div>';
      html += '    </div>';
      html += '  </div>';
      html += '  <div class="trend-compare-gauge"><div class="trend-compare-gauge-fill ' + (diffG <= 0 ? 'gauge-cheaper' : 'gauge-pricier') + '" style="width:' + gaugePctG.toFixed(1) + '%"></div></div>';
      html += '  <div class="trend-impact-box"><div class="trend-impact-icon">' + impactGIcon + '</div><div class="trend-impact-text"><span class="trend-impact-val ' + impactGClass + '">' + impactGText + '</span> rispetto alla media nazionale.</div></div>';
      html += '</div>';

      html += '</div>';

      compareGrid.innerHTML = html;
      compareEl.style.display = '';
    } else {
      compareEl.style.display = 'none';
    }
  }

  // ── Snapshot bar ──
  var snapB = document.getElementById('trendSnapBenzina');
  var snapG = document.getElementById('trendSnapGasolio');
  var snapS = document.getElementById('trendSnapStazioni');
  var snapDB = document.getElementById('trendSnapDeltaB');
  var snapDG = document.getElementById('trendSnapDeltaG');
  if (snapB && siteData.medie) {
    var m = siteData.medie;
    
    // Odometer animation
    function animateValue(obj, start, end, duration) {
      if (!obj) return;
      var startTimestamp = null;
      var step = function(timestamp) {
        if (!startTimestamp) startTimestamp = timestamp;
        var progress = Math.min((timestamp - startTimestamp) / duration, 1);
        var ease = 1 - Math.pow(1 - progress, 4); // easeOutQuart
        obj.textContent = (start + (end - start) * ease).toFixed(3) + ' €';
        if (progress < 1) {
          window.requestAnimationFrame(step);
        } else {
          obj.textContent = end.toFixed(3) + ' €';
        }
      };
      window.requestAnimationFrame(step);
    }
    
    if (m.benzina != null) {
      if (snapB.textContent === '—') animateValue(snapB, 0, m.benzina, 1200);
      else snapB.textContent = m.benzina.toFixed(3) + ' €';
    }
    if (m.gasolio != null && snapG) {
      if (snapG.textContent === '—') animateValue(snapG, 0, m.gasolio, 1200);
      else snapG.textContent = m.gasolio.toFixed(3) + ' €';
    }
    if (snapS) {
      var ns = Math.max(m.n_stazioni_benzina || 0, m.n_stazioni_gasolio || 0);
      snapS.textContent = ns > 999 ? '~' + (ns / 1000).toFixed(1) + 'k' : String(ns);
    }
    // Delta vs ieri
    if (snapDB && storico.length >= 2) {
      var prev = storico[storico.length - 2];
      var curr = storico[storico.length - 1];
      var giornoRif = giornoConfronto(prev, curr);
      if (curr.benzina != null && prev.benzina != null) {
        var dCentB = Math.round((curr.benzina - prev.benzina) * 1000) / 10;
        snapDB.textContent = (dCentB > 0 ? '+' : '') + dCentB.toFixed(1) + ' cent ' + (giornoRif === 'ieri' ? 'da ieri' : 'dal ' + giornoRif);
        snapDB.className = 'trend-snap-delta' + (Math.abs(dCentB) < 0.05 ? '' : dCentB > 0 ? ' snap-up' : ' snap-down');
      }
      if (snapDG && curr.gasolio != null && prev.gasolio != null) {
        var dCentG = Math.round((curr.gasolio - prev.gasolio) * 1000) / 10;
        snapDG.textContent = (dCentG > 0 ? '+' : '') + dCentG.toFixed(1) + ' cent ' + (giornoRif === 'ieri' ? 'da ieri' : 'dal ' + giornoRif);
        snapDG.className = 'trend-snap-delta' + (Math.abs(dCentG) < 0.05 ? '' : dCentG > 0 ? ' snap-up' : ' snap-down');
      }
      
      // Update Radarino banner if available
      if (giornoRif === 'ieri' && typeof window.updateRadarinoBanner === 'function' && typeof dCentB !== 'undefined' && typeof dCentG !== 'undefined') {
        var stateKey = dCentB.toFixed(1) + '_' + dCentG.toFixed(1);
        if (window._radarinoTrendLastState !== stateKey) {
          window._radarinoTrendLastState = stateKey;
          var bannerMsgs = [];
          if (dCentB > 0.5 && dCentG > 0.5) {
            bannerMsgs.push("Ouch! Oggi sia benzina che gasolio sono in aumento (+" + dCentB.toFixed(1) + " cent). Se sei in riserva, fai il pieno oggi prima di ulteriori rincari! 📈<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Trova il distributore più economico in zona</a>");
            bannerMsgs.push("I rincari internazionali si fanno sentire: entrambi i carburanti salgono rispetto a ieri. Fai il pieno prima che i prezzi salgano ancora. 💸<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Trova un distributore vicino a te</a>");
          } else if (dCentB < -0.5 && dCentG < -0.5) {
            bannerMsgs.push("Ottime notizie dal mercato! Oggi c'è un calo generale, la benzina scende di " + Math.abs(dCentB).toFixed(1) + " centesimi. 📉 Il prezzo potrebbe scendere ancora, metti 20€ e aspetta a fare il pieno!<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Cerca un distributore vicino a te</a>");
            bannerMsgs.push("Oggi i grafici puntano verso il basso per tutti i carburanti! Aspetta a fare il pieno per risparmiare di più nei prossimi giorni. 🚗<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Trova il prezzo migliore per oggi</a>");
          } else if (dCentB > 0.5) {
            bannerMsgs.push("Oggi la benzina sale di " + dCentB.toFixed(1) + " centesimi rispetto a ieri. Fai il pieno oggi prima che il prezzo salga ancora! ⛽<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Cerca un distributore in zona</a>");
          } else if (dCentG > 0.5) {
            bannerMsgs.push("Attenzione al gasolio, oggi sale di " + dCentG.toFixed(1) + " centesimi. Conviene fare il pieno oggi prima di ulteriori rincari! 📊<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Cerca un distributore in zona</a>");
          } else if (dCentB < -0.5) {
            bannerMsgs.push("La benzina costa " + Math.abs(dCentB).toFixed(1) + " centesimi in meno di ieri! 🟢 Potrebbe scendere ancora, ti consiglio di non fare il pieno ma mettere solo il necessario.<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Trova il distributore più vicino</a>");
          } else if (dCentG < -0.5) {
            bannerMsgs.push("Gasolio in discesa! Oggi risparmi " + Math.abs(dCentG).toFixed(1) + " centesimi rispetto a ieri. 🔵 Aspetta qualche giorno per il pieno, il prezzo potrebbe calare ancora!<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Cerca il distributore più vicino</a>");
          } else {
            bannerMsgs.push("Il mercato oggi è stabile, le variazioni rispetto a ieri sono minime. Nessuno scossone in vista! ⚖️<br><br><a href=\"/?focus=1\" class=\"sa-link sa-btn-patch\">Controlla i prezzi odierni</a>");
            bannerMsgs.push("Giornata tranquilla per i carburanti. È il momento ideale per analizzare il grafico a 90 giorni e capire il trend a lungo termine! 📉<br><br><button onclick=\"document.getElementById('btnTrend90').click(); document.getElementById('btnTrend90').scrollIntoView({behavior: 'smooth', block: 'center'})\" class=\"sa-link sa-btn-patch\">Guarda storico 90 giorni</button>");
          }
          window.updateRadarinoBanner(bannerMsgs);
        }
      }
    }
  }
}
