/* sparklines.js — sparkline bezier per price card benzina/gasolio
   Funzioni top-level (non IIFE): renderSparklines e' chiamata da renderPriceCards
   nell'inline, dal resize handler e dal theme toggle in theme.js. */

function renderSparklines() {
  if (!siteData || !siteData.storico || siteData.storico.length < 2) return;
  const bVals = siteData.storico.map(s => s.benzina).filter(v => v != null);
  const gVals = siteData.storico.map(s => s.gasolio).filter(v => v != null);
  const dates = siteData.storico.map(s => s.data).filter((v,i) => siteData.storico[i].benzina != null);
  if (bVals.length > 1) drawSparkline('chartBenzina', bVals, '#22c55e', 'sparkTooltipB', dates);
  if (gVals.length > 1) drawSparkline('chartGasolio', gVals, '#3b82f6', 'sparkTooltipG', dates);
}

/* ── Bezier sparkline with tooltip ──
   FIX 1 — bezierPath NON chiama più ctx.moveTo internamente.
   Il moveTo creava un nuovo subpath nel mezzo del path del fill,
   causando un'area chart con forma sbagliata (diagonale invece di baseline).
   Il chiamante posiziona il pennello prima di invocare bezierPath. */
function drawSparkline(canvasId, data, color, tooltipId, dates) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !data.length) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  canvas.style.width = rect.width + 'px';
  canvas.style.height = rect.height + 'px';
  ctx.scale(dpr, dpr);

  const w = rect.width, h = rect.height;
  const min = Math.min(...data) - 0.005;
  const max = Math.max(...data) + 0.005;
  const range = max - min || 1;

  const pts = data.map((v, i) => ({
    x: (i / (data.length - 1)) * w,
    y: h - ((v - min) / range) * (h - 8) - 4,
    v: v
  }));

  // bezierPath disegna solo le curve — il moveTo iniziale è responsabilità del chiamante
  function bezierPath(points) {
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

  ctx.clearRect(0, 0, w, h);

  // Fill: la baseline scende a h, poi lineTo al primo punto, poi la curva, poi chiude
  ctx.beginPath();
  ctx.moveTo(pts[0].x, h);
  ctx.lineTo(pts[0].x, pts[0].y); // pennello ora su pts[0] — bezierPath continua da qui
  bezierPath(pts);
  ctx.lineTo(pts[pts.length - 1].x, h);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, color + '20');
  grad.addColorStop(0.7, color + '08');
  grad.addColorStop(1, 'transparent');
  ctx.fillStyle = grad;
  ctx.fill();

  // Stroke: moveTo esplicito prima di bezierPath
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  bezierPath(pts);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();

  const last = pts[pts.length - 1];
  ctx.beginPath();
  ctx.arc(last.x, last.y, 8, 0, Math.PI * 2);
  ctx.fillStyle = color + '18';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(last.x, last.y, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(last.x, last.y, 2, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();

  // Sparkline hover tooltip
  const tooltip = document.getElementById(tooltipId);
  if (tooltip) {
    const parent = canvas.parentElement;
    parent.addEventListener('mousemove', (e) => {
      const r = parent.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const idx = Math.round((mx / r.width) * (data.length - 1));
      const ci = Math.max(0, Math.min(data.length - 1, idx));
      const dateStr = dates && dates[ci] ? dates[ci].split('-').slice(1).reverse().join('/') : '';
      tooltip.textContent = data[ci].toFixed(3) + ' \u20AC' + (dateStr ? ' \u00B7 ' + dateStr : '');
      tooltip.style.left = (pts[ci].x) + 'px';
      tooltip.style.top = (pts[ci].y - 28) + 'px';
      tooltip.classList.add('show');
    });
    parent.addEventListener('mouseleave', () => { tooltip.classList.remove('show'); });
  }
}
