/* ── Dynamic Grid Beams (Elettrificata / Radioattiva) ── */
(function() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }

  // Su schermi piccoli il canvas è coperto dal contenuto: nessun valore visivo, spreca GPU/batteria
  if (window.innerWidth < 768) return;

  const canvas = document.getElementById('bgGridCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });

  let width, height;
  function resize() {
    width = window.innerWidth + 84;
    height = window.innerHeight + 84;
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
  }
  window.addEventListener('resize', resize, { passive: true });
  resize();

  const GRID_SIZE = 42;
  const SPEED = 0.10; // Molto lento
  const MAX_HISTORY = 40; // Scia molto più corta
  
  // Colori "spaziali"
  const COLORS = [
    { rgb: '34, 211, 238' },  // Ciano luminoso
    { rgb: '168, 85, 247' },  // Viola / Porpora
    { rgb: '59, 130, 246' },  // Blu profondo
    { rgb: '224, 242, 254' }  // Bianco-Blu stellare
  ];

  class Particle {
    constructor() {
      this.reset();
    }

    reset() {
      const col = Math.floor(Math.random() * (width / GRID_SIZE));
      const row = Math.floor(Math.random() * (height / GRID_SIZE));
      this.cx = col * GRID_SIZE;
      this.cy = row * GRID_SIZE;
      
      this.corners = [
        {x: this.cx, y: this.cy},
        {x: this.cx + GRID_SIZE, y: this.cy},
        {x: this.cx + GRID_SIZE, y: this.cy + GRID_SIZE},
        {x: this.cx, y: this.cy + GRID_SIZE}
      ];

      this.dir = Math.random() > 0.5 ? 1 : -1;
      this.targetIdx = Math.floor(Math.random() * 4);
      this.currentIdx = (this.targetIdx - this.dir + 4) % 4;
      
      this.x = this.corners[this.currentIdx].x;
      this.y = this.corners[this.currentIdx].y;
      
      this.history = [{x: this.x, y: this.y}];
      
      // Viaggia meno (max 1 o 2 lati)
      this.sidesToTravel = 1 + Math.floor(Math.random() * 2);
      this.sidesTraveled = 0;
      
      this.state = 'moving'; // moving, twinkling, dead
      this.twinkleRadius = 1.5;
      this.twinkleAlpha = 1;
      
      this.color = COLORS[Math.floor(Math.random() * COLORS.length)].rgb;
    }

    update() {
      if (this.state === 'dead') return;

      if (this.state === 'twinkling') {
        this.twinkleRadius += 0.2; // Espansione leggerissima
        this.twinkleAlpha -= 0.05; // Sparisce in 20 frame
        
        if (this.history.length > 0) {
          this.history.shift(); 
        }
        
        if (this.twinkleAlpha <= 0 && this.history.length === 0) {
          this.state = 'dead';
        }
        return;
      }

      const tx = this.corners[this.targetIdx].x;
      const ty = this.corners[this.targetIdx].y;
      
      const dx = tx - this.x;
      const dy = ty - this.y;
      const dist = Math.sqrt(dx*dx + dy*dy);

      if (dist <= SPEED) {
        this.x = tx;
        this.y = ty;
        this.sidesTraveled++;
        
        if (this.sidesTraveled >= this.sidesToTravel) {
          this.state = 'twinkling';
        } else {
          this.currentIdx = this.targetIdx;
          this.targetIdx = (this.targetIdx + this.dir + 4) % 4;
        }
      } else {
        this.x += (dx / dist) * SPEED;
        this.y += (dy / dist) * SPEED;
      }

      this.history.push({x: this.x, y: this.y});
      if (this.history.length > MAX_HISTORY) {
        this.history.shift();
      }
    }

    draw(ctx) {
      if (this.history.length < 2 && this.state === 'dead') return;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      
      for (let i = 0; i < this.history.length - 1; i++) {
        const p1 = this.history[i];
        const p2 = this.history[i + 1];
        const progress = i / this.history.length;
        
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        
        ctx.strokeStyle = `rgba(${this.color}, ${progress * 0.8})`;
        ctx.lineWidth = 0.5 + progress; // Coda molto fine
        ctx.stroke();
      }

      const head = this.history[this.history.length - 1] || {x: this.x, y: this.y};

      if (this.state === 'moving' && head) {
          ctx.beginPath();
          ctx.arc(head.x, head.y, 1.2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${this.color}, 0.9)`;
          ctx.shadowBlur = 6;
          ctx.shadowColor = `rgba(${this.color}, 0.9)`;
          ctx.fill();
          ctx.shadowBlur = 0;
      } else if (this.state === 'twinkling' && this.twinkleAlpha > 0) {
          // Piccolissimo luccichio (stella) che svanisce
          ctx.beginPath();
          ctx.arc(head.x, head.y, this.twinkleRadius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${this.color}, ${this.twinkleAlpha})`;
          ctx.shadowBlur = 10;
          ctx.shadowColor = `rgba(${this.color}, ${this.twinkleAlpha})`;
          ctx.fill();
          ctx.shadowBlur = 0;
      }
    }
  }

  const particles = [];
  const MAX_PARTICLES = 6; // Più rari e meno numerosi

  let isTabActive = true;
  document.addEventListener('visibilitychange', () => {
    isTabActive = !document.hidden;
  });

  let wasReduced = false;
  function loop() {
    const isReduced = document.documentElement.getAttribute('data-rb-motion') === 'reduce';
    if (!isTabActive || isReduced) {
      if (isReduced && !wasReduced) {
        ctx.clearRect(0, 0, width, height); // Pulisce le particelle invece di congelarle
      }
      wasReduced = isReduced;
      setTimeout(() => requestAnimationFrame(loop), 200);
      return;
    }
    wasReduced = false;

    ctx.clearRect(0, 0, width, height);

    // Spawn rate molto basso (circa 1 volta ogni 5-10 secondi)
    if (particles.length < MAX_PARTICLES && Math.random() < 0.003) {
      particles.push(new Particle());
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.update();
      p.draw(ctx);
      
      if (p.state === 'dead') {
        particles.splice(i, 1);
      }
    }

    requestAnimationFrame(loop);
  }

  loop();
})();
