/* ==========================================================================
   Queimada Simulator LAN — Renderer Canvas 2D + Rede Socket.IO + Controles
   100% jogável só com teclado (WASD/Setas + ESPAÇO + Q/E/R) ou com mouse
   ========================================================================== */

(() => {
  'use strict';

  const socket = io();
  const UI = window.QueimadaUI;

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const victoryCanvas = document.getElementById('victoryCanvas');
  const vCtx = victoryCanvas.getContext('2d');

  // --- Dimensões e Geometria da Quadra ---
  const W = 1120;
  const H = 580;

  const COURT = {
    x: 34,
    y: 90,
    w: 1052,
    h: 462,
    right: 34 + 1052,
    bottom: 90 + 462,
    graveW: 118,
    leftGraveX: 34 + 118,
    rightGraveX: 34 + 1052 - 118,
    midX: 34 + 1052 / 2,
    midY: 90 + 462 / 2
  };

  // Posições fixas das 3 lápides decorativas/dinâmicas em cada faixa de Cemitério
  const TOMBSTONE_YS = [COURT.y + 110, COURT.midY, COURT.bottom - 110];

  const COLORS = {
    ink: '#22272c',
    paper: '#faf5e8',
    paperCard: '#fffdf8',
    blue: '#2563eb',
    blueLight: '#60a5fa',
    blueDark: '#1d4ed8',
    red: '#dc2626',
    redLight: '#f87171',
    redDark: '#b91c1c',
    gold: '#f59e0b',
    stoneLight: '#e2dfd7',
    stoneMid: '#c8c4ba',
    stoneDark: '#8e8a80',
    chalk: 'rgba(255, 253, 245, 0.92)'
  };

  const COMBO_CODES = new Set(['KeyQ', 'KeyE', 'KeyR']);
  const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

  // --- Áudio Procedural (Web Audio API) ---
  const Sound = (() => {
    let audioCtx = null;
    let enabled = true;

    function ensure() {
      if (!enabled) return null;
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    }

    function playTone(freq, endFreq, duration, type = 'triangle', gainVal = 0.12, delay = 0) {
      const ac = ensure();
      if (!ac) return;
      const t0 = ac.currentTime + delay;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    return {
      toggle: () => {
        enabled = !enabled;
        UI.setSoundLabel(enabled);
      },
      throwBall: (tier) => {
        if (tier === 'perfect') {
          playTone(260, 740, 0.16, 'sawtooth', 0.11);
          playTone(520, 920, 0.14, 'triangle', 0.1, 0.03);
        } else if (tier === 'good') playTone(220, 480, 0.14, 'triangle', 0.11);
        else playTone(190, 120, 0.16, 'sine', 0.09);
      },
      bounce: () => playTone(165, 95, 0.09, 'sine', 0.08),
      pickup: () => playTone(360, 520, 0.08, 'triangle', 0.08),
      passCatch: () => {
        playTone(420, 620, 0.09, 'triangle', 0.09);
        playTone(620, 760, 0.09, 'sine', 0.07, 0.05);
      },
      comboStep: (stepIdx) => {
        const notes = [440, 554, 659, 880];
        const f = notes[Math.min(stepIdx, notes.length - 1)];
        playTone(f, f * 1.08, 0.1, 'triangle', 0.13);
      },
      comboSuccess: () => {
        playTone(523, 523, 0.12, 'triangle', 0.13, 0);
        playTone(659, 659, 0.12, 'triangle', 0.13, 0.06);
        playTone(784, 1046, 0.22, 'triangle', 0.14, 0.12);
      },
      comboFail: () => playTone(240, 110, 0.18, 'sawtooth', 0.12),
      burn: () => {
        playTone(180, 65, 0.22, 'sawtooth', 0.15, 0);
        playTone(1420, 1320, 0.18, 'sine', 0.08, 0.08);
        playTone(1520, 1480, 0.22, 'sine', 0.07, 0.22);
      },
      victory: () => {
        [523, 659, 784, 1046].forEach((n, i) => playTone(n, n, i === 3 ? 0.42 : 0.14, 'triangle', 0.14, i * 0.11));
      },
      click: () => playTone(540, 420, 0.05, 'triangle', 0.06)
    };
  })();

  // --- Utilitários de Traço Manual (Hand-Drawn Sketch) ---
  function hashRand(seed) {
    const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  function sketchLine(c, x1, y1, x2, y2, seed = 1, wobble = 1.6, strokes = 2) {
    for (let s = 0; s < strokes; s++) {
      c.beginPath();
      const segs = Math.max(2, Math.floor(Math.hypot(x2 - x1, y2 - y1) / 38));
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const jx = (hashRand(seed + s * 31 + i * 7.3) - 0.5) * wobble * (i === 0 || i === segs ? 0.4 : 1);
        const jy = (hashRand(seed + s * 53 + i * 11.1) - 0.5) * wobble * (i === 0 || i === segs ? 0.4 : 1);
        const px = x1 + (x2 - x1) * t + jx;
        const py = y1 + (y2 - y1) * t + jy;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.stroke();
    }
  }

  function sketchDashedLine(c, x1, y1, x2, y2, dashLen = 14, gapLen = 11, seed = 10) {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const dx = (x2 - x1) / dist;
    const dy = (y2 - y1) / dist;
    let cur = 0;
    let idx = 0;
    while (cur < dist) {
      const end = Math.min(dist, cur + dashLen);
      sketchLine(c, x1 + dx * cur, y1 + dy * cur, x1 + dx * end, y1 + dy * end, seed + idx * 13, 1.2, 1);
      cur += dashLen + gapLen;
      idx++;
    }
  }

  function sketchCircle(c, cx, cy, r, seed = 1, wobble = 1.4, strokes = 1) {
    for (let s = 0; s < strokes; s++) {
      c.beginPath();
      for (let i = 0; i <= 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        const dr = (hashRand(seed + s * 29 + i * 5.7) - 0.5) * wobble;
        const px = cx + Math.cos(a) * (r + dr);
        const py = cy + Math.sin(a) * (r + dr);
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
      c.stroke();
    }
  }

  function sketchRoundedRect(c, x, y, w, h, r, fill, stroke, lineWidth = 2.2) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lineWidth; c.stroke(); }
  }

  // --- Pré-renderização da Quadra Verde do NAC ---
  const courtCache = document.createElement('canvas');
  courtCache.width = W;
  courtCache.height = H;

  function buildCourtBackground() {
    const b = courtCache.getContext('2d');
    b.clearRect(0, 0, W, H);
    b.fillStyle = '#faf5e8';
    b.fillRect(0, 0, W, H);

    const sunsetGrad = b.createLinearGradient(0, 0, W, 150);
    sunsetGrad.addColorStop(0, 'rgba(255, 206, 128, 0.42)');
    sunsetGrad.addColorStop(0.5, 'rgba(255, 232, 182, 0.24)');
    sunsetGrad.addColorStop(1, 'rgba(255, 186, 118, 0.34)');
    b.fillStyle = sunsetGrad;
    b.fillRect(0, 0, W, COURT.y + 10);

    b.fillStyle = 'rgba(110, 90, 55, 0.045)';
    for (let i = 0; i < 420; i++) b.fillRect(hashRand(i * 3.1) * W, hashRand(i * 7.7) * H, 2, 2);

    // Sol de fim de tarde e árvores ao fundo da grade
    b.save();
    const sunX = 1040, sunY = 44;
    const sunGlow = b.createRadialGradient(sunX, sunY, 6, sunX, sunY, 68);
    sunGlow.addColorStop(0, 'rgba(253, 224, 71, 0.72)');
    sunGlow.addColorStop(1, 'rgba(253, 224, 71, 0)');
    b.fillStyle = sunGlow;
    b.beginPath(); b.arc(sunX, sunY, 68, 0, Math.PI * 2); b.fill();
    b.fillStyle = '#fde047';
    b.beginPath(); b.arc(sunX, sunY, 20, 0, Math.PI * 2); b.fill();
    b.strokeStyle = '#ca8a04'; b.lineWidth = 1.8;
    sketchCircle(b, sunX, sunY, 20, 77, 1.5, 1);

    [
      { x: 96, y: 54, r: 34, c: '#74b362' },
      { x: 140, y: 60, r: 28, c: '#5c9d4c' },
      { x: 280, y: 64, r: 26, c: '#6ba85a' },
      { x: 850, y: 58, r: 32, c: '#6ca959' },
      { x: 910, y: 64, r: 24, c: '#569346' }
    ].forEach((tr, idx) => {
      b.fillStyle = tr.c; b.globalAlpha = 0.55;
      b.beginPath(); b.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2); b.fill();
      b.globalAlpha = 0.7; b.strokeStyle = '#365e2d'; b.lineWidth = 1.4;
      sketchCircle(b, tr.x, tr.y, tr.r, 200 + idx * 17, 2.8, 1);
    });
    b.restore();

    // Grade / Cerca desenhada no topo da quadra
    const fenceTop = 26, fenceBot = COURT.y;
    b.save();
    b.beginPath(); b.rect(COURT.x - 4, fenceTop, COURT.w + 8, fenceBot - fenceTop); b.clip();
    b.strokeStyle = 'rgba(55, 65, 81, 0.32)'; b.lineWidth = 1.25;
    for (let x = COURT.x - 60; x <= COURT.right + 60; x += 20) {
      b.beginPath(); b.moveTo(x, fenceTop); b.lineTo(x + 56, fenceBot); b.stroke();
      b.beginPath(); b.moveTo(x + 56, fenceTop); b.lineTo(x, fenceBot); b.stroke();
    }
    b.restore();

    b.strokeStyle = '#374151'; b.lineWidth = 2.6;
    sketchLine(b, COURT.x - 2, fenceTop, COURT.right + 2, fenceTop, 31, 1.3, 2);
    b.lineWidth = 2.2;
    sketchLine(b, COURT.x - 2, fenceBot, COURT.right + 2, fenceBot, 32, 1.1, 1);

    for (let i = 0; i <= 10; i++) {
      const px = COURT.x + (COURT.w / 10) * i;
      b.strokeStyle = '#2d3748'; b.lineWidth = 3.2;
      sketchLine(b, px, fenceTop - 5, px, fenceBot + 2, 100 + i * 9, 1.2, 1);
      b.fillStyle = '#4b5563'; b.fillRect(px - 3.5, fenceTop - 7, 7, 4);
    }

    // Quadra verde com textura de lápis de cor
    b.save();
    b.fillStyle = 'rgba(34, 39, 44, 0.14)';
    b.fillRect(COURT.x + 5, COURT.y + 5, COURT.w, COURT.h);
    const grassGrad = b.createLinearGradient(COURT.x, COURT.y, COURT.x, COURT.bottom);
    grassGrad.addColorStop(0, '#559c48');
    grassGrad.addColorStop(0.5, '#62ab54');
    grassGrad.addColorStop(1, '#4c8f41');
    b.fillStyle = grassGrad;
    b.fillRect(COURT.x, COURT.y, COURT.w, COURT.h);

    // Tonalidade sutil diferenciando as faixas dos Cemitérios
    b.fillStyle = 'rgba(55, 65, 81, 0.12)';
    b.fillRect(COURT.x, COURT.y, COURT.graveW, COURT.h);
    b.fillStyle = 'rgba(55, 65, 81, 0.12)';
    b.fillRect(COURT.rightGraveX, COURT.y, COURT.graveW, COURT.h);

    for (let i = 0; i < 10; i++) {
      if (i % 2 === 0) {
        b.fillStyle = 'rgba(255, 255, 240, 0.042)';
        const sw = COURT.w / 10;
        b.fillRect(COURT.x + i * sw, COURT.y, sw, COURT.h);
      }
    }

    b.beginPath(); b.rect(COURT.x, COURT.y, COURT.w, COURT.h); b.clip();
    for (let i = 0; i < 650; i++) {
      const sx = COURT.x + hashRand(i * 19.3) * COURT.w;
      const sy = COURT.y + hashRand(i * 23.7) * COURT.h;
      const len = 18 + hashRand(i * 11.9) * 34;
      const ang = -0.35 + (hashRand(i * 5.3) - 0.5) * 0.25;
      b.strokeStyle = i % 3 === 0
        ? 'rgba(255, 255, 225, 0.08)'
        : (i % 2 === 0 ? 'rgba(36, 82, 30, 0.11)' : 'rgba(116, 196, 98, 0.12)');
      b.lineWidth = 1.4 + hashRand(i * 2.1) * 1.6;
      b.beginPath(); b.moveTo(sx, sy); b.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len); b.stroke();
    }

    // Tufinhos de grama
    b.strokeStyle = 'rgba(32, 74, 26, 0.26)'; b.lineWidth = 1.5;
    for (let i = 0; i < 40; i++) {
      const gx = COURT.x + 18 + hashRand(i * 41.1) * (COURT.w - 36);
      const gy = COURT.y + 18 + hashRand(i * 47.9) * (COURT.h - 36);
      b.beginPath();
      b.moveTo(gx, gy); b.lineTo(gx - 4, gy - 7);
      b.moveTo(gx, gy); b.lineTo(gx + 1, gy - 8);
      b.moveTo(gx, gy); b.lineTo(gx + 5, gy - 6);
      b.stroke();
    }

    const sunBeam = b.createLinearGradient(COURT.right, COURT.y, COURT.midX - 180, COURT.bottom);
    sunBeam.addColorStop(0, 'rgba(255, 228, 150, 0.16)');
    sunBeam.addColorStop(1, 'rgba(255, 228, 150, 0)');
    b.fillStyle = sunBeam;
    b.fillRect(COURT.x, COURT.y, COURT.w, COURT.h);
    b.restore();

    // Linhas de giz brancas
    b.save();
    b.strokeStyle = COLORS.chalk; b.lineCap = 'round'; b.lineWidth = 4;
    sketchLine(b, COURT.x + 4, COURT.y + 4, COURT.right - 4, COURT.y + 4, 11, 1.5, 2);
    sketchLine(b, COURT.x + 4, COURT.bottom - 4, COURT.right - 4, COURT.bottom - 4, 12, 1.5, 2);
    sketchLine(b, COURT.x + 4, COURT.y + 4, COURT.x + 4, COURT.bottom - 4, 13, 1.5, 2);
    sketchLine(b, COURT.right - 4, COURT.y + 4, COURT.right - 4, COURT.bottom - 4, 14, 1.5, 2);

    b.lineWidth = 4.2;
    sketchLine(b, COURT.midX, COURT.y + 5, COURT.midX, COURT.bottom - 5, 15, 1.8, 2);
    b.lineWidth = 3.2;
    sketchCircle(b, COURT.midX, COURT.midY, 54, 16, 1.9, 2);
    b.fillStyle = COLORS.chalk; b.beginPath(); b.arc(COURT.midX, COURT.midY, 5.5, 0, Math.PI * 2); b.fill();

    // Linhas tracejadas dos Cemitérios
    b.lineWidth = 3.6; b.strokeStyle = 'rgba(255, 253, 245, 0.94)';
    sketchDashedLine(b, COURT.leftGraveX, COURT.y + 8, COURT.leftGraveX, COURT.bottom - 8, 14, 11, 21);
    sketchDashedLine(b, COURT.rightGraveX, COURT.y + 8, COURT.rightGraveX, COURT.bottom - 8, 14, 11, 22);

    // Rótulo sutil de Cemitério no topo das faixas (limpo e discreto)
    b.fillStyle = 'rgba(255, 253, 245, 0.62)';
    b.font = "700 10.5px 'Poppins', sans-serif";
    b.textAlign = 'center'; b.textBaseline = 'middle';
    b.fillText('CEMITÉRIO', COURT.x + COURT.graveW / 2, COURT.y + 22);
    b.fillText('CEMITÉRIO', COURT.rightGraveX + COURT.graveW / 2, COURT.y + 22);

    // Contorno de caneta preta da quadra
    b.strokeStyle = COLORS.ink; b.lineWidth = 2.6;
    sketchLine(b, COURT.x, COURT.y, COURT.right, COURT.y, 41, 1.3, 1);
    sketchLine(b, COURT.x, COURT.bottom, COURT.right, COURT.bottom, 42, 1.3, 1);
    sketchLine(b, COURT.x, COURT.y, COURT.x, COURT.bottom, 43, 1.3, 1);
    sketchLine(b, COURT.right, COURT.y, COURT.right, COURT.bottom, 44, 1.3, 1);
    b.restore();
  }
  buildCourtBackground();

  // --- Desenho das Lápides Ilustradas no Cemitério (100% visuais, sem colisão) ---
  function drawTombstone(cx, cy, occupant, popProgress, seed) {
    ctx.save();
    ctx.translate(cx, cy);

    const isOccupied = Boolean(occupant);
    const scale = isOccupied ? (0.85 + Math.sin(Math.min(1, popProgress) * Math.PI * 0.5) * 0.15 + (popProgress < 1 ? Math.sin(popProgress * Math.PI) * 0.16 : 0)) : 0.9;
    ctx.scale(scale, scale);

    // Sombra suave no chão
    ctx.fillStyle = isOccupied ? 'rgba(20, 42, 18, 0.34)' : 'rgba(20, 42, 18, 0.20)';
    ctx.beginPath();
    ctx.ellipse(2, 22, 23, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Brilho sutil atrás da lápide ocupada para destaque bem-humorado
    if (isOccupied) {
      const teamColor = occupant.team === 'blue' ? 'rgba(59, 130, 246, 0.28)' : 'rgba(239, 68, 68, 0.28)';
      ctx.fillStyle = teamColor;
      ctx.beginPath();
      ctx.ellipse(0, 4, 29, 28, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pedra principal da lápide (arco arredondado feito à mão)
    const w = 36;
    const h = 38;
    ctx.globalAlpha = isOccupied ? 0.98 : 0.64;

    // Lateral 3D suave em grafite
    ctx.fillStyle = COLORS.stoneDark;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 4, 18);
    ctx.lineTo(-w / 2 + 4, -4);
    ctx.arc(4, -4, w / 2, Math.PI, 0, false);
    ctx.lineTo(w / 2 + 4, 18);
    ctx.closePath();
    ctx.fill();

    // Face frontal da lápide
    ctx.fillStyle = isOccupied ? '#f3f1eb' : COLORS.stoneLight;
    ctx.strokeStyle = isOccupied ? COLORS.ink : '#4b5563';
    ctx.lineWidth = isOccupied ? 2.2 : 1.7;
    ctx.beginPath();
    ctx.moveTo(-w / 2, 19);
    ctx.lineTo(-w / 2, -4);
    ctx.arc(0, -4, w / 2, Math.PI, 0, false);
    ctx.lineTo(w / 2, 19);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Base retangular da lápide
    sketchRoundedRect(ctx, -w / 2 - 4, 16, w + 8, 7, 3, COLORS.stoneMid, isOccupied ? COLORS.ink : '#4b5563', 1.6);

    // Pequena rachadura rabiscada à mão
    ctx.strokeStyle = 'rgba(75, 85, 99, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (seed % 2 === 0) {
      ctx.moveTo(-12, -14); ctx.lineTo(-8, -9); ctx.lineTo(-10, -5);
    } else {
      ctx.moveTo(11, -13); ctx.lineTo(7, -8); ctx.lineTo(9, -4);
    }
    ctx.stroke();

    // Musgo / graminha fofa na base da lápide
    ctx.fillStyle = '#4c8f41';
    ctx.beginPath();
    ctx.arc(-15, 20, 4.5, 0, Math.PI * 2);
    ctx.arc(-10, 21, 3.5, 0, Math.PI * 2);
    ctx.arc(14, 21, 3.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#2d5c26';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-17, 22); ctx.lineTo(-20, 16);
    ctx.moveTo(15, 22); ctx.lineTo(18, 15);
    ctx.moveTo(17, 22); ctx.lineTo(21, 18);
    ctx.stroke();

    if (isOccupied) {
      // Bolinha colorida do time no topo da lápide
      const teamMain = occupant.team === 'blue' ? COLORS.blue : COLORS.red;
      ctx.fillStyle = teamMain;
      ctx.beginPath();
      ctx.arc(0, -12, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Sigla do jogador queimado (J1..J6) limpa e bem visível
      ctx.fillStyle = COLORS.ink;
      ctx.font = "800 13px 'Poppins', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(occupant.label, 0, 5);
    } else {
      // Lápide vazia decorativa: apenas cruzinha fofa em grafite suave
      ctx.strokeStyle = '#6b7280';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(0, 6);
      ctx.moveTo(-5.5, -4); ctx.lineTo(5.5, -4);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawCemeteryTombstones() {
    const leftX = COURT.x + 28;
    const rightX = COURT.right - 28;

    // 3 lápides na faixa do Cemitério Vermelho (esquerda)
    for (let slot = 0; slot < 3; slot++) {
      const occ = renderPlayers.find(
        (p) => p.team === 'red' && p.graveSlot === slot && (p.state === 'graveyard' || p.state === 'moving_to_grave')
      ) || null;
      const pop = occ ? (tombPopProgress.get(occ.id) ?? 1) : 1;
      drawTombstone(leftX, TOMBSTONE_YS[slot], occ, pop, 10 + slot);
    }

    // 3 lápides na faixa do Cemitério Azul (direita)
    for (let slot = 0; slot < 3; slot++) {
      const occ = renderPlayers.find(
        (p) => p.team === 'blue' && p.graveSlot === slot && (p.state === 'graveyard' || p.state === 'moving_to_grave')
      ) || null;
      const pop = occ ? (tombPopProgress.get(occ.id) ?? 1) : 1;
      drawTombstone(rightX, TOMBSTONE_YS[slot], occ, pop, 20 + slot);
    }
  }

  // --- Estado Local do Cliente ---
  let mySlotId = null;
  let myTeam = null;
  let myLabel = '';
  let myName = '';
  let spectatingLive = false;

  let serverState = null;
  let renderPlayers = [];
  let renderBall = { x: COURT.midX, y: COURT.midY, spin: 0, trail: [] };
  let comboCardBounds = null;
  const tombPopProgress = new Map();

  let particles = [];
  let floatingTexts = [];
  let screenShake = { time: 0, mag: 0 };
  let localClock = 0;

  // Controle híbrido: teclado em 1º plano (WASD/Setas + ESPAÇO), mouse como opção secundária
  const keysDown = new Set();
  let aimMode = 'keyboard'; // 'keyboard' | 'mouse'
  const mouse = { x: COURT.midX, y: COURT.midY, inside: false, lastX: 0, lastY: 0 };
  let lastInputSent = '';
  let lastAimEmitTs = 0;

  // --- Efeitos Visuais ---
  function triggerShake(mag, duration = 0.22) {
    screenShake.mag = Math.max(screenShake.mag, mag);
    screenShake.time = Math.max(screenShake.time, duration);
  }

  function spawnParticles(x, y, color, count = 14, speedMin = 70, speedMax = 240) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: 3 + Math.random() * 4.5, color,
        life: 0.35 + Math.random() * 0.35, maxLife: 0.7,
        shape: Math.random() < 0.35 ? 'star' : 'dot'
      });
    }
  }

  function spawnFloatingText(x, y, text, color = COLORS.ink, size = 26) {
    floatingTexts.push({
      x: Math.max(95, Math.min(W - 95, x)),
      y: Math.max(115, Math.min(H - 60, y)),
      text, color, size, life: 1.05, maxLife: 1.05, rot: (Math.random() - 0.5) * 0.14
    });
  }

  // --- Cálculo Inteligente de Mira (Teclado + Auto-alvo ou Mouse) ---
  function computeMyAimTarget(me) {
    if (!me) return { x: COURT.midX, y: COURT.midY, autoTarget: null, mode: 'keyboard' };

    if (aimMode === 'mouse' && mouse.inside) {
      return { x: mouse.x, y: mouse.y, autoTarget: null, mode: 'mouse' };
    }

    // 1. Se estiver segurando tecla de direção, mira nessa direção
    let ix = 0;
    let iy = 0;
    if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) iy -= 1;
    if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) iy += 1;
    if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) ix -= 1;
    if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) ix += 1;

    if (ix !== 0 || iy !== 0) {
      const len = Math.hypot(ix, iy);
      return {
        x: me.x + (ix / len) * 235,
        y: me.y + (iy / len) * 235,
        autoTarget: null,
        mode: 'keyboard_dir'
      };
    }

    // 2. Parado: mira automaticamente no adversário vivo mais próximo!
    let nearest = null;
    let bestD = Infinity;
    for (const op of renderPlayers) {
      if (op.team === me.team || op.state !== 'alive') continue;
      const d = Math.hypot(op.x - me.x, op.y - me.y);
      if (d < bestD) {
        bestD = d;
        nearest = op;
      }
    }
    if (nearest) {
      return { x: nearest.x, y: nearest.y, autoTarget: nearest, mode: 'keyboard_auto' };
    }

    const dir = me.team === 'blue' ? (me.state === 'graveyard' ? -1 : 1) : (me.state === 'graveyard' ? 1 : -1);
    return { x: me.x + dir * 235, y: me.y, autoTarget: null, mode: 'keyboard_dir' };
  }

  // --- Inicialização da UI (separada em public/ui.js) ---
  UI.init({
    isJoined: () => mySlotId !== null,
    onUiClick: () => Sound.click(),
    onJoin: (name, team) => socket.emit('lobby:join', { name, team }),
    onLeave: () => socket.emit('lobby:leave'),
    onWatchLive: () => {
      spectatingLive = true;
      if (serverState) {
        UI.syncPhaseOverlays(serverState.phase, mySlotId, spectatingLive, serverState.victory);
      }
    },
    onStartMatch: () => socket.emit('match:start'),
    onBackToLobby: () => socket.emit('match:backToLobby'),
    onTopLobbyClick: () => {
      if (serverState && serverState.phase === 'playing' && mySlotId === null) {
        spectatingLive = false;
        UI.syncPhaseOverlays(serverState.phase, mySlotId, spectatingLive, serverState.victory);
      } else {
        socket.emit('match:backToLobby');
      }
    },
    onToggleSound: () => Sound.toggle()
  });

  // --- Eventos Socket.IO ---
  socket.on('connect', () => UI.setConnectionState(true));
  socket.on('disconnect', () => UI.setConnectionState(false));

  socket.on('lobby:joined', ({ slotId, label, team, name }) => {
    mySlotId = slotId;
    myLabel = label;
    myTeam = team;
    myName = name;
    spectatingLive = false;
    UI.setJoinedState({ slotId, label, team, name });
    Sound.click();
  });

  socket.on('lobby:left', () => {
    mySlotId = null;
    myLabel = '';
    myTeam = null;
    UI.setJoinedState(null);
  });

  socket.on('lobby:error', (msg) => {
    UI.showLobbyError(msg);
    Sound.comboFail();
  });

  socket.on('lobby:state', (lobby) => {
    UI.renderLobby(lobby, mySlotId, myTeam);
  });

  socket.on('game:state', (snapshot) => {
    serverState = snapshot;

    if (renderPlayers.length === 0) {
      renderPlayers = snapshot.players.map((p) => ({ ...p }));
      renderBall.x = snapshot.ball.x;
      renderBall.y = snapshot.ball.y;
    }

    if (snapshot.phase !== 'playing') {
      spectatingLive = false;
      if (snapshot.phase === 'lobby') tombPopProgress.clear();
    }

    UI.syncPhaseOverlays(snapshot.phase, mySlotId, spectatingLive, snapshot.victory);
    UI.syncScoreboard(snapshot, mySlotId);
    UI.updatePossessionBanner(snapshot, mySlotId);
  });

  socket.on('game:event', (ev) => {
    switch (ev.type) {
      case 'match_start':
        tombPopProgress.clear();
        Sound.click();
        spawnFloatingText(ev.x, ev.y, 'VALENDO!', ev.team === 'blue' ? COLORS.blue : COLORS.red, 28);
        break;
      case 'throw':
        Sound.throwBall(ev.tier);
        if (ev.tier === 'perfect') {
          triggerShake(4.5, 0.14);
          spawnParticles(ev.ballX, ev.ballY, COLORS.gold, 12, 90, 220);
          spawnFloatingText(ev.x, ev.y - 42, 'NA MOSCA!', '#15803d', 25);
        } else if (ev.tier === 'weak') {
          spawnFloatingText(ev.x, ev.y - 38, 'FRACO!', '#b91c1c', 20);
        }
        break;
      case 'bounce':
        Sound.bounce();
        spawnParticles(ev.x, ev.y, '#fef3c7', 6, 40, 120);
        break;
      case 'pickup':
        Sound.pickup();
        break;
      case 'pass':
        Sound.passCatch();
        spawnParticles(ev.x, ev.y, ev.team === 'blue' ? COLORS.blueLight : COLORS.redLight, 8, 50, 140);
        spawnFloatingText(ev.x, ev.y - 38, 'PASSE!', ev.team === 'blue' ? COLORS.blueDark : COLORS.redDark, 20);
        break;
      case 'grave_catch':
        Sound.passCatch();
        spawnFloatingText(ev.x, ev.y - 38, 'CEMITÉRIO!', '#374151', 20);
        break;
      case 'combo_step':
        Sound.comboStep(ev.step || 0);
        spawnParticles(ev.x, ev.y - 16, '#4ade80', 7, 50, 140);
        break;
      case 'combo_success':
        Sound.comboSuccess();
        triggerShake(7.5, 0.22);
        spawnParticles(ev.x, ev.y, ev.team === 'blue' ? COLORS.blueLight : COLORS.redLight, 20, 100, 290);
        spawnParticles(ev.x, ev.y, COLORS.gold, 10, 70, 200);
        spawnFloatingText(ev.x, ev.y - 46, 'COMBO!', '#15803d', 30);
        spawnFloatingText(ev.x, ev.y - 20, 'AGARROU!', ev.team === 'blue' ? COLORS.blueDark : COLORS.redDark, 21);
        break;
      case 'combo_fail':
        Sound.comboFail();
        spawnFloatingText(ev.x, ev.y - 46, 'ERROU!', '#dc2626', 23);
        break;
      case 'burn':
        Sound.burn();
        tombPopProgress.set(ev.victimId, 0);
        triggerShake(11, 0.32);
        spawnParticles(ev.x, ev.y, ev.team === 'blue' ? COLORS.blue : COLORS.red, 26, 90, 320);
        spawnParticles(ev.x, ev.y, '#fef08a', 12, 60, 190);
        spawnFloatingText(ev.x, ev.y - 44, 'QUEIMADO!', '#dc2626', 32);
        spawnFloatingText(ev.graveX, ev.graveY - 36, 'CEMITÉRIO!', '#374151', 22);
        break;
      case 'victory':
        Sound.victory();
        break;
      default:
        break;
    }
  });

  // --- Envio de Inputs Locais (Teclado + Mouse Secundário) ---
  function sendInput(force = false) {
    if (mySlotId === null) return;
    if (!serverState || serverState.phase !== 'playing') return;

    const me = renderPlayers[mySlotId];
    const target = computeMyAimTarget(me);

    const payload = {
      up: keysDown.has('KeyW') || keysDown.has('ArrowUp'),
      down: keysDown.has('KeyS') || keysDown.has('ArrowDown'),
      left: keysDown.has('KeyA') || keysDown.has('ArrowLeft'),
      right: keysDown.has('KeyD') || keysDown.has('ArrowRight'),
      aimX: Math.round(target.x),
      aimY: Math.round(target.y)
    };

    const sig = `${payload.up}|${payload.down}|${payload.left}|${payload.right}|${payload.aimX}|${payload.aimY}`;
    if (force || sig !== lastInputSent) {
      lastInputSent = sig;
      socket.emit('player:input', payload);
    }
  }

  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H
    };
  }

  canvas.addEventListener('mousemove', (e) => {
    const pt = getCanvasCoords(e);
    const moved = Math.hypot(pt.x - mouse.lastX, pt.y - mouse.lastY);
    mouse.x = pt.x;
    mouse.y = pt.y;
    mouse.inside = true;
    if (moved > 8) {
      aimMode = 'mouse';
      mouse.lastX = pt.x;
      mouse.lastY = pt.y;
    }

    const now = performance.now();
    if (
      mySlotId !== null &&
      serverState &&
      serverState.phase === 'playing' &&
      serverState.ball.state === 'held' &&
      serverState.ball.holderId === mySlotId &&
      now - lastAimEmitTs > 35
    ) {
      lastAimEmitTs = now;
      sendInput(true);
    }
  });

  canvas.addEventListener('mouseleave', () => {
    mouse.inside = false;
  });

  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!serverState || serverState.phase !== 'playing' || mySlotId === null) return;
    const pt = getCanvasCoords(e);
    mouse.x = pt.x;
    mouse.y = pt.y;
    aimMode = 'mouse';

    // 1. Clique opcional no cartão de Combo de Defesa
    if (serverState.combo && serverState.combo.defenderId === mySlotId && comboCardBounds) {
      const b = comboCardBounds;
      if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) {
        socket.emit('player:comboKey', { code: 'COMBO_CLICK' });
        return;
      }
    }

    // 2. Arremesso secundário por clique do mouse
    if (serverState.ball.state === 'held' && serverState.ball.holderId === mySlotId) {
      socket.emit('player:throw', { aimX: pt.x, aimY: pt.y });
    }
  });

  window.addEventListener('keydown', (e) => {
    if (UI.isTypingName()) return;

    if (
      serverState &&
      serverState.phase === 'playing' &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)
    ) {
      e.preventDefault();
    }

    if (MOVE_CODES.has(e.code)) {
      aimMode = 'keyboard';
    }

    const wasDown = keysDown.has(e.code);
    keysDown.add(e.code);
    if (!wasDown) sendInput();

    if (e.repeat || mySlotId === null || !serverState || serverState.phase !== 'playing') return;

    // 1. Combo de defesa pelo teclado: Q / E / R (exclusivo do jogador alvo!)
    if (serverState.combo && serverState.combo.defenderId === mySlotId && COMBO_CODES.has(e.code)) {
      socket.emit('player:comboKey', { code: e.code });
      return;
    }

    // 2. Arremesso principal pela BARRA DE ESPAÇO (trava a barra de força e joga!)
    if (e.code === 'Space' && serverState.ball.state === 'held' && serverState.ball.holderId === mySlotId) {
      const me = renderPlayers[mySlotId];
      const target = computeMyAimTarget(me);
      socket.emit('player:throw', { aimX: target.x, aimY: target.y });
    }
  });

  window.addEventListener('keyup', (e) => {
    if (keysDown.delete(e.code)) {
      sendInput();
    }
  });

  window.addEventListener('blur', () => {
    keysDown.clear();
    sendInput(true);
  });

  // --- Atualização Visual & Interpolação (60 FPS) ---
  function updateVisuals(dt) {
    localClock += dt;

    // Animação de pop das lápides recém-destacadas
    for (const [pid, prog] of tombPopProgress.entries()) {
      if (prog < 1) {
        tombPopProgress.set(pid, Math.min(1, prog + dt * 2.4));
      }
    }

    if (serverState) {
      const alpha = Math.min(1, dt * 22);
      serverState.players.forEach((sp, i) => {
        if (!renderPlayers[i]) {
          renderPlayers[i] = { ...sp };
        } else {
          const rp = renderPlayers[i];
          const jumpDist = Math.hypot(sp.x - rp.x, sp.y - rp.y);
          if (jumpDist > 180) {
            rp.x = sp.x;
            rp.y = sp.y;
          } else {
            rp.x += (sp.x - rp.x) * alpha;
            rp.y += (sp.y - rp.y) * alpha;
          }
          rp.vx = sp.vx;
          rp.vy = sp.vy;
          rp.state = sp.state;
          rp.graveSlot = sp.graveSlot;
          rp.facing = sp.facing;
          rp.walkPhase = sp.walkPhase;
          rp.throwAnim = sp.throwAnim;
          rp.catchAnim = sp.catchAnim;
          rp.name = sp.name;
          rp.isBot = sp.isBot;
          rp.aimX = sp.aimX;
          rp.aimY = sp.aimY;
        }
      });

      const sb = serverState.ball;
      const bJump = Math.hypot(sb.x - renderBall.x, sb.y - renderBall.y);
      if (bJump > 220) {
        renderBall.x = sb.x;
        renderBall.y = sb.y;
      } else {
        const bAlpha = Math.min(1, dt * 26);
        renderBall.x += (sb.x - renderBall.x) * bAlpha;
        renderBall.y += (sb.y - renderBall.y) * bAlpha;
      }
      renderBall.spin = sb.spin;

      if (sb.state === 'flying') {
        renderBall.trail.push({ x: renderBall.x, y: renderBall.y });
        const maxTrail = sb.powerTier === 'perfect' ? 16 : 9;
        if (renderBall.trail.length > maxTrail) renderBall.trail.shift();
      } else if (renderBall.trail.length > 0) {
        renderBall.trail.shift();
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }

    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const ft = floatingTexts[i];
      ft.y -= 36 * dt;
      ft.life -= dt;
      if (ft.life <= 0) floatingTexts.splice(i, 1);
    }

    if (screenShake.time > 0) {
      screenShake.time = Math.max(0, screenShake.time - dt);
      if (screenShake.time === 0) screenShake.mag = 0;
    }
  }

  // --- Renderização Principal ---
  function render() {
    ctx.save();
    ctx.fillStyle = COLORS.paper;
    ctx.fillRect(0, 0, W, H);

    if (screenShake.time > 0) {
      ctx.translate((Math.random() - 0.5) * screenShake.mag * 2, (Math.random() - 0.5) * screenShake.mag * 2);
    }

    // 1. Fundo da Quadra
    ctx.drawImage(courtCache, 0, 0);
    comboCardBounds = null;

    // 2. Lápides ilustradas no Cemitério (camada visual abaixo dos bonecos e da bola)
    drawCemeteryTombstones();

    if (serverState) {
      const sb = serverState.ball;
      const iHoldBall = serverState.phase === 'playing' && sb.state === 'held' && sb.holderId === mySlotId;

      // 3. Mira pontilhada (teclado direcional/auto-alvo ou mouse) quando VOCÊ segura a bola
      if (iHoldBall) {
        const me = renderPlayers[mySlotId];
        if (me) drawAimLine(me);
      }

      // 4. Jogadores
      [...renderPlayers].sort((a, b) => a.y - b.y).forEach((p) => drawPlayer(p, sb));

      // 5. Bola
      drawBall(sb);

      // 6. Partículas
      drawParticles();

      // 7. Barra contextual "FORÇA DA BOLA" — aparece em destaque APENAS quando VOCÊ está com a bola!
      if (iHoldBall) {
        const holder = renderPlayers[mySlotId];
        if (holder) drawPowerBar(holder, serverState.powerBar.value);
      }

      // 8. Cartão compacto de Combo de Defesa (Q / E / R)
      if (serverState.phase === 'playing' && serverState.combo) {
        drawDefenseComboUI(serverState.combo);
      }
    }

    // 9. Textos flutuantes
    drawFloatingTexts();
    ctx.restore();
  }

  function drawAimLine(holder) {
    const target = computeMyAimTarget(holder);
    const dx = target.x - holder.x;
    const dy = target.y - holder.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 10) return;

    const maxLen = target.autoTarget ? Math.max(0, dist - 26) : Math.min(dist, 225);
    const ux = dx / dist;
    const uy = dy / dist;
    const ex = holder.x + ux * maxLen;
    const ey = holder.y + uy * maxLen;

    ctx.save();
    ctx.strokeStyle = holder.team === 'blue' ? 'rgba(29, 78, 216, 0.80)' : 'rgba(185, 28, 28, 0.80)';
    ctx.lineWidth = 2.8;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(holder.x + ux * 26, holder.y + uy * 26);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.setLineDash([]);

    // Ponta da seta
    const ang = Math.atan2(uy, ux);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(ang - 0.45) * 12, ey - Math.sin(ang - 0.45) * 12);
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(ang + 0.45) * 12, ey - Math.sin(ang + 0.45) * 12);
    ctx.stroke();

    // Marcador de alvo automático no adversário mais próximo (modo teclado parado)
    if (target.autoTarget) {
      const t = target.autoTarget;
      const pulseR = 25 + Math.sin(localClock * 9) * 2.5;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(t.x, t.y - 4, pulseR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (target.mode === 'mouse' && mouse.inside) {
      ctx.strokeStyle = 'rgba(34, 39, 44, 0.58)';
      ctx.lineWidth = 2;
      sketchCircle(ctx, mouse.x, mouse.y, 11, 505, 1.1, 1);
      ctx.beginPath();
      ctx.moveTo(mouse.x - 15, mouse.y); ctx.lineTo(mouse.x - 7, mouse.y);
      ctx.moveTo(mouse.x + 7, mouse.y); ctx.lineTo(mouse.x + 15, mouse.y);
      ctx.moveTo(mouse.x, mouse.y - 15); ctx.lineTo(mouse.x, mouse.y - 7);
      ctx.moveTo(mouse.x, mouse.y + 7); ctx.lineTo(mouse.x, mouse.y + 15);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPlayer(p, sb) {
    const isBlue = p.team === 'blue';
    const primary = isBlue ? COLORS.blue : COLORS.red;
    const dark = isBlue ? COLORS.blueDark : COLORS.redDark;
    const isMe = p.id === mySlotId;
    const isHolder = sb.state === 'held' && sb.holderId === p.id;
    const isThreatened = serverState.combo && serverState.combo.defenderId === p.id;
    const moving = Math.hypot(p.vx, p.vy) > 12;
    const bob = moving ? Math.abs(Math.sin(p.walkPhase)) * 4 : Math.sin(localClock * 3 + p.id) * 1.2;

    ctx.save();
    ctx.translate(p.x, p.y);

    // Sombra
    ctx.fillStyle = 'rgba(20, 48, 16, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 18, 17, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Anel de destaque no chão
    if (isThreatened) {
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(0, 17, 25 + Math.sin(localClock * 18) * 3, 11, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (isHolder) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.ellipse(0, 17, 23, 10, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (isMe) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(0, 17, 22, 9.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (p.state === 'graveyard') ctx.globalAlpha = 0.9;
    const bodyY = -bob;
    const legSwing = moving ? Math.sin(p.walkPhase) * 8 : 0;

    // Pernas
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-5, bodyY + 6); ctx.lineTo(-7 - legSwing * 0.5, 16);
    ctx.moveTo(5, bodyY + 6); ctx.lineTo(7 + legSwing * 0.5, 16);
    ctx.stroke();

    // Tênis
    ctx.fillStyle = '#fffdf7';
    ctx.beginPath();
    ctx.ellipse(-7 - legSwing * 0.5, 17, 4.5, 2.5, 0, 0, Math.PI * 2);
    ctx.ellipse(7 + legSwing * 0.5, 17, 4.5, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Camiseta
    ctx.fillStyle = primary;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-12, bodyY - 8);
    ctx.quadraticCurveTo(0, bodyY - 12, 12, bodyY - 8);
    ctx.lineTo(10, bodyY + 8);
    ctx.quadraticCurveTo(0, bodyY + 11, -10, bodyY + 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Braços
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 3;
    if (isHolder) {
      ctx.beginPath();
      ctx.moveTo(-10, bodyY - 4); ctx.lineTo(p.facing * 12, bodyY - 1);
      ctx.moveTo(10, bodyY - 4); ctx.lineTo(p.facing * 14, bodyY + 2);
      ctx.stroke();
    } else if (p.throwAnim > 0 || p.catchAnim > 0) {
      ctx.beginPath();
      ctx.moveTo(-10, bodyY - 4); ctx.lineTo(-18, bodyY - 14);
      ctx.moveTo(10, bodyY - 4); ctx.lineTo(18, bodyY - 14);
      ctx.stroke();
    } else {
      const armSwing = moving ? Math.cos(p.walkPhase) * 6 : 0;
      ctx.beginPath();
      ctx.moveTo(-11, bodyY - 4); ctx.lineTo(-16, bodyY + 4 + armSwing);
      ctx.moveTo(11, bodyY - 4); ctx.lineTo(16, bodyY + 4 - armSwing);
      ctx.stroke();
    }

    // Cabeça
    const headY = bodyY - 21;
    ctx.fillStyle = '#fff5e4';
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.arc(0, headY, 11.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Faixa na testa
    ctx.fillStyle = primary;
    ctx.fillRect(-10.5, headY - 7.5, 21, 4.5);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(-10.5, headY - 7.5, 21, 4.5);

    // Olhos
    const lookX = Math.sign(renderBall.x - p.x) * 1.8;
    ctx.fillStyle = COLORS.ink;
    if (p.state === 'graveyard') {
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(-5, headY - 1); ctx.lineTo(-2, headY + 2);
      ctx.moveTo(-2, headY - 1); ctx.lineTo(-5, headY + 2);
      ctx.moveTo(2, headY - 1); ctx.lineTo(5, headY + 2);
      ctx.moveTo(5, headY - 1); ctx.lineTo(2, headY + 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(-3.5 + lookX, headY + 0.5, 1.7, 0, Math.PI * 2);
      ctx.arc(3.5 + lookX, headY + 0.5, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Boca
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (isThreatened) ctx.arc(lookX * 0.5, headY + 5.5, 2.7, 0, Math.PI * 2);
    else if (p.catchAnim > 0) ctx.arc(0, headY + 4, 4, 0, Math.PI);
    else if (isHolder) { ctx.moveTo(-3, headY + 5.5); ctx.lineTo(3, headY + 4.8); }
    else ctx.arc(0, headY + 3.5, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    // Sigla na camisa
    ctx.fillStyle = '#ffffff';
    ctx.font = "800 9.5px 'Poppins', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(p.label, 0, bodyY + 0.5);

    // Etiqueta de nome limpa: destaque para humanos/você, super discreta para bots
    const tagText = isMe ? `★ ${p.name}` : p.name;
    if (tagText) {
      const bounceY = isHolder ? Math.sin(localClock * 8) * 2.5 : 0;
      if (p.isBot && !isMe) {
        ctx.font = "600 10px 'Poppins', sans-serif";
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255, 253, 245, 0.85)';
        ctx.strokeText(p.label, 0, headY - 19 + bounceY);
        ctx.fillStyle = dark;
        ctx.fillText(p.label, 0, headY - 19 + bounceY);
      } else {
        ctx.font = "700 10.5px 'Poppins', sans-serif";
        const tw = Math.max(42, ctx.measureText(tagText).width + 12);
        const bg = isMe ? '#fef08a' : COLORS.paperCard;
        const border = isMe ? '#b45309' : dark;
        sketchRoundedRect(ctx, -tw / 2, headY - 30 + bounceY, tw, 16, 7, bg, border, isMe ? 1.8 : 1.4);
        ctx.fillStyle = isMe ? '#78350f' : dark;
        ctx.fillText(tagText, 0, headY - 21.5 + bounceY);
      }
    }

    ctx.restore();
  }

  function drawBall(sb) {
    const r = 12;
    ctx.save();

    if (renderBall.trail.length > 1) {
      for (let i = 0; i < renderBall.trail.length; i++) {
        const t = renderBall.trail[i];
        const frac = (i + 1) / renderBall.trail.length;
        ctx.beginPath();
        ctx.arc(t.x, t.y, r * frac * 0.92, 0, Math.PI * 2);
        ctx.fillStyle = sb.powerTier === 'perfect'
          ? `rgba(250, 204, 21, ${frac * 0.55})`
          : `rgba(255, 255, 255, ${frac * 0.36})`;
        ctx.fill();
      }
    }

    if (sb.state !== 'held') {
      ctx.fillStyle = 'rgba(20, 48, 16, 0.25)';
      ctx.beginPath();
      ctx.ellipse(renderBall.x + 2, renderBall.y + (sb.state === 'flying' ? 14 : 8), r * 0.9, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (sb.live && sb.state === 'flying') {
      ctx.strokeStyle = sb.powerTier === 'perfect' ? '#facc15' : (sb.team === 'blue' ? COLORS.blueLight : COLORS.redLight);
      ctx.lineWidth = sb.powerTier === 'perfect' ? 3.5 : 2.2;
      ctx.beginPath();
      ctx.arc(renderBall.x, renderBall.y, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.translate(renderBall.x, renderBall.y);
    ctx.rotate(renderBall.spin);

    const bGrad = ctx.createRadialGradient(-3, -4, 2, 0, 0, r);
    bGrad.addColorStop(0, '#fff7ed');
    bGrad.addColorStop(0.35, '#fb923c');
    bGrad.addColorStop(1, '#ea580c');
    ctx.fillStyle = bGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(124, 45, 18, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(-6, 0, r * 0.78, -0.75, 0.75); ctx.stroke();
    ctx.beginPath(); ctx.arc(6, 0, r * 0.78, Math.PI - 0.75, Math.PI + 0.75); ctx.stroke();

    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  // Barra contextual de "FORÇA DA BOLA" (slim, limpa e só aparece quando VOCÊ segura a bola)
  function drawPowerBar(holder, meterVal) {
    const barW = 340;
    const barH = 24;
    const bx = (W - barW) / 2;
    const by = 43;

    ctx.save();
    sketchRoundedRect(ctx, bx - 14, 14, barW + 32, 62, 12, 'rgba(35, 40, 46, 0.14)', null);
    sketchRoundedRect(ctx, bx - 16, 11, barW + 32, 62, 12, COLORS.paperCard, '#d97706', 2.4);

    const teamColor = holder.team === 'blue' ? COLORS.blueDark : COLORS.redDark;
    ctx.fillStyle = COLORS.ink;
    ctx.font = "800 12px 'Poppins', sans-serif";
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('FORÇA', bx, 26);

    ctx.fillStyle = teamColor;
    ctx.textAlign = 'right';
    ctx.font = "700 11.5px 'Poppins', sans-serif";
    ctx.fillText('ESPAÇO ↵', bx + barW, 26);

    // Zonas coloridas
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, barW, barH);
    ctx.clip();
    [
      { from: 0.0, to: 0.24, color: '#f87171' },
      { from: 0.24, to: 0.41, color: '#fde047' },
      { from: 0.41, to: 0.59, color: '#4ade80' },
      { from: 0.59, to: 0.76, color: '#fde047' },
      { from: 0.76, to: 1.0, color: '#f87171' }
    ].forEach((z) => {
      ctx.fillStyle = z.color;
      ctx.fillRect(bx + z.from * barW, by, (z.to - z.from) * barW + 1, barH);
    });
    ctx.restore();

    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.1;
    ctx.strokeRect(bx, by, barW, barH);

    ctx.fillStyle = '#14532d';
    ctx.font = "700 12px 'Poppins', sans-serif";
    ctx.textAlign = 'center';
    ctx.fillText('★', bx + barW * 0.5, by + barH / 2 + 0.5);

    // Cursor oscilando
    const cx = bx + meterVal * barW;
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(cx, by - 4);
    ctx.lineTo(cx, by + barH + 4);
    ctx.stroke();

    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.moveTo(cx, by - 2);
    ctx.lineTo(cx - 6, by - 10);
    ctx.lineTo(cx + 6, by - 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Cartão compacto e limpo de Combo de Defesa (Q / E / R)
  function drawDefenseComboUI(combo) {
    const def = renderPlayers[combo.defenderId];
    if (!def) return;
    const isForMe = combo.defenderId === mySlotId;
    const keyCount = combo.keys.length;
    const cardW = Math.max(186, keyCount * 54 + 42);
    const cardH = 82;

    const cx = Math.max(COURT.x + 8, Math.min(COURT.right - cardW - 8, def.x - cardW / 2));
    const cy = Math.max(COURT.y + 8, Math.min(COURT.bottom - cardH - 8, def.y - 118));

    if (isForMe) {
      comboCardBounds = { x: cx, y: cy, w: cardW, h: cardH };
    }

    ctx.save();
    ctx.fillStyle = 'rgba(20, 26, 32, 0.10)';
    ctx.fillRect(0, 0, W, H);

    const borderCol = isForMe ? '#d97706' : (def.team === 'blue' ? COLORS.blueDark : COLORS.redDark);
    sketchRoundedRect(ctx, cx, cy, cardW, cardH, 12, isForMe ? '#fffbeb' : COLORS.paperCard, borderCol, isForMe ? 3 : 2.2);

    ctx.fillStyle = borderCol;
    ctx.font = "800 12px 'Poppins', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const heading = isForMe ? '⚡ DEFENDA!' : `⚡ ${def.name}`;
    ctx.fillText(heading, cx + cardW / 2, cy + 16);

    const spacing = 54;
    const startX = cx + cardW / 2 - ((keyCount - 1) * spacing) / 2;
    const keyY = cy + 45;

    combo.keys.forEach((k, idx) => {
      const done = idx < combo.index;
      const current = idx === combo.index;
      const kw = 40;
      const kh = 28;
      const kx = startX + idx * spacing - kw / 2;
      const ky = keyY - kh / 2;

      ctx.save();
      if (current) {
        const pulse = 1 + Math.sin(localClock * 22) * 0.07;
        ctx.translate(kx + kw / 2, ky + kh / 2);
        ctx.scale(pulse, pulse);
        ctx.translate(-(kx + kw / 2), -(ky + kh / 2));
      }
      sketchRoundedRect(
        ctx, kx, ky, kw, kh, 7,
        done ? '#4ade80' : (current ? '#fef08a' : '#f3ede0'),
        done ? '#15803d' : (current ? '#b45309' : COLORS.ink),
        current ? 2.6 : 1.9
      );
      ctx.fillStyle = done ? '#14532d' : COLORS.ink;
      ctx.font = "800 14px 'Poppins', sans-serif";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(done ? '✓' : k.label, kx + kw / 2, ky + kh / 2 + 0.5);
      ctx.restore();
    });

    const frac = Math.max(0, combo.timer / combo.maxTimer);
    const tbX = cx + 16;
    const tbY = cy + cardH - 14;
    const tbW = cardW - 32;
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(tbX, tbY, tbW, 7);
    ctx.fillStyle = frac > 0.45 ? '#22c55e' : (frac > 0.22 ? '#f59e0b' : '#ef4444');
    ctx.fillRect(tbX, tbY, tbW * frac, 7);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(tbX, tbY, tbW, 7);

    ctx.restore();
  }

  function drawParticles() {
    for (const pt of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.2;
      if (pt.shape === 'star') {
        ctx.translate(pt.x, pt.y);
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          ctx.lineTo(Math.cos(a) * pt.r * 1.4, Math.sin(a) * pt.r * 1.4);
          ctx.lineTo(Math.cos(a + Math.PI / 4) * pt.r * 0.5, Math.sin(a + Math.PI / 4) * pt.r * 0.5);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawFloatingTexts() {
    for (const ft of floatingTexts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.5);
      const sc = ft.life > ft.maxLife - 0.14 ? 1.18 : 1.0;
      ctx.translate(ft.x, ft.y);
      ctx.rotate(ft.rot);
      ctx.scale(sc, sc);
      ctx.font = `800 ${ft.size}px 'Architects Daughter', 'Poppins', cursive`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#fffdf7';
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);
      ctx.restore();
    }
  }

  function renderVictoryCelebration(timeMs) {
    if (!serverState || serverState.phase !== 'victory' || !serverState.victory) return;
    const t = timeMs * 0.001;
    const w = victoryCanvas.width;
    const h = victoryCanvas.height;
    vCtx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2 + 10;
    const jump = Math.abs(Math.sin(t * 5.2)) * 20;
    const primary = serverState.victory.winnerTeam === 'blue' ? COLORS.blue : COLORS.red;

    vCtx.save();
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + Math.sin(t * 2) * 0.08;
      const r1 = 54 + (i % 2) * 8;
      const r2 = 78 + Math.sin(t * 6 + i) * 7;
      vCtx.strokeStyle = i % 2 === 0 ? '#f59e0b' : primary;
      vCtx.lineWidth = i % 2 === 0 ? 3.2 : 2.4;
      vCtx.lineCap = 'round';
      vCtx.beginPath();
      vCtx.moveTo(cx + Math.cos(ang) * r1, cy - 10 + Math.sin(ang) * r1 * 0.8);
      vCtx.lineTo(cx + Math.cos(ang) * r2, cy - 10 + Math.sin(ang) * r2 * 0.8);
      vCtx.stroke();
    }

    vCtx.fillStyle = 'rgba(34, 39, 44, 0.16)';
    vCtx.beginPath(); vCtx.ellipse(cx, cy + 54, 28 - jump * 0.3, 7.5, 0, 0, Math.PI * 2); vCtx.fill();

    vCtx.translate(cx, cy - jump);
    vCtx.strokeStyle = COLORS.ink; vCtx.lineWidth = 4.4; vCtx.lineCap = 'round';
    vCtx.beginPath(); vCtx.moveTo(-8, 16); vCtx.lineTo(-22, 42); vCtx.moveTo(8, 16); vCtx.lineTo(22, 42); vCtx.stroke();

    vCtx.fillStyle = primary; vCtx.lineWidth = 3.2;
    vCtx.beginPath();
    vCtx.moveTo(-18, -12); vCtx.quadraticCurveTo(0, -18, 18, -12);
    vCtx.lineTo(14, 18); vCtx.quadraticCurveTo(0, 23, -14, 18);
    vCtx.closePath(); vCtx.fill(); vCtx.stroke();

    const wave = Math.sin(t * 10) * 6;
    vCtx.lineWidth = 4.2; vCtx.beginPath();
    vCtx.moveTo(-16, -6); vCtx.lineTo(-38, -32 + wave);
    vCtx.moveTo(16, -6); vCtx.lineTo(38, -32 - wave);
    vCtx.stroke();

    vCtx.fillStyle = '#fff5e4'; vCtx.lineWidth = 3.2;
    vCtx.beginPath(); vCtx.arc(0, -32, 18, 0, Math.PI * 2); vCtx.fill(); vCtx.stroke();
    vCtx.fillStyle = primary; vCtx.fillRect(-16.5, -43, 33, 7); vCtx.lineWidth = 2; vCtx.strokeRect(-16.5, -43, 33, 7);

    vCtx.strokeStyle = COLORS.ink; vCtx.lineWidth = 2.4;
    vCtx.beginPath(); vCtx.arc(-6, -30, 3.5, Math.PI * 1.1, Math.PI * 1.9); vCtx.stroke();
    vCtx.beginPath(); vCtx.arc(6, -30, 3.5, Math.PI * 1.1, Math.PI * 1.9); vCtx.stroke();

    vCtx.fillStyle = '#ef4444'; vCtx.beginPath(); vCtx.arc(0, -25, 7, 0, Math.PI); vCtx.closePath(); vCtx.fill(); vCtx.stroke();
    vCtx.fillStyle = '#fef08a'; vCtx.font = "800 15px 'Poppins', sans-serif"; vCtx.textAlign = 'center'; vCtx.textBaseline = 'middle';
    vCtx.fillText('★', 0, 4);
    vCtx.restore();
  }

  // --- Loop Principal ---
  let lastTs = performance.now();
  function mainLoop(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    updateVisuals(dt);
    render();
    renderVictoryCelebration(ts);
    requestAnimationFrame(mainLoop);
  }

  requestAnimationFrame(mainLoop);
})();
