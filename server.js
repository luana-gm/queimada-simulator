'use strict';

const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');

// ============================================================================
// Configuração do Servidor HTTP + Socket.IO (LAN 0.0.0.0:3000)
// ============================================================================
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

// ============================================================================
// Constantes da Quadra ("Área Verde do NAC") — Mesma geometria do Cliente
// ============================================================================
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
  leftGraveX: 34 + 118,           // Cemitério do Time Vermelho (atrás do Azul)
  rightGraveX: 34 + 1052 - 118,   // Cemitério do Time Azul (atrás do Vermelho)
  midX: 34 + 1052 / 2,
  midY: 90 + 462 / 2
};

const COMBO_ALPHABET = [
  { code: 'KeyQ', label: 'Q' },
  { code: 'KeyE', label: 'E' },
  { code: 'KeyR', label: 'R' }
];
const COMBO_CODES = new Set(COMBO_ALPHABET.map((k) => k.code));

const VICTORY_SHOUTS = [
  'OLÉÉÉ!',
  'VALEU, GALERA!',
  'DONOS DA ÁREA VERDE!',
  'NINGUÉM SEGURA!',
  'QUEIMADA RAIZ DO NAC!'
];

// ============================================================================
// Estado Oficial (Authoritative Server State)
// ============================================================================
let gamePhase = 'lobby'; // 'lobby' | 'playing' | 'victory'
let startingTeamNext = 'blue';
let winnerTeam = 'blue';
let victoryShout = 'OLÉÉÉ!';
let autoStartTimer = null;
let autoStartSeconds = 0;

function getSpawnCoords(id) {
  const blueCenter = (COURT.leftGraveX + COURT.midX) / 2;
  const redCenter = (COURT.midX + COURT.rightGraveX) / 2;
  const ys = [COURT.y + 115, COURT.midY, COURT.bottom - 115];
  if (id === 0) return { x: blueCenter - 40, y: ys[0] };
  if (id === 1) return { x: blueCenter + 35, y: ys[1] };
  if (id === 2) return { x: blueCenter - 40, y: ys[2] };
  if (id === 3) return { x: redCenter + 40, y: ys[0] };
  if (id === 4) return { x: redCenter - 35, y: ys[1] };
  return { x: redCenter + 40, y: ys[2] };
}

function createInitialSlots() {
  const arr = [];
  for (let i = 0; i < 6; i++) {
    const team = i < 3 ? 'blue' : 'red';
    const label = `J${i + 1}`;
    const pos = getSpawnCoords(i);
    arr.push({
      id: i,
      label,
      team,
      socketId: null,
      name: '',
      isBot: false,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      r: 20,
      speed: 258,
      state: 'alive',       // 'alive' | 'moving_to_grave' | 'graveyard'
      graveSlot: -1,        // 0..2 quando queimado, para destacar lápide correspondente
      graveAnim: null,
      walkPhase: i * 1.1,
      facing: team === 'blue' ? 1 : -1,
      throwAnim: 0,
      catchAnim: 0,
      input: { up: false, down: false, left: false, right: false, aimX: COURT.midX, aimY: COURT.midY },
      aiTimer: 0.4 + Math.random() * 0.6,
      aiTarget: { x: pos.x, y: pos.y },
      aiHoldTimer: 0
    });
  }
  return arr;
}

const players = createInitialSlots();

let ball = {
  x: COURT.midX,
  y: COURT.midY,
  vx: 0,
  vy: 0,
  r: 12,
  state: 'held',       // 'held' | 'flying' | 'loose'
  holderId: 1,
  team: 'blue',
  live: false,
  powerTier: 'good',
  ignorePlayerId: -1,
  ignoreTimer: 0,
  comboTriedIds: new Set(),
  holdTime: 0,
  spin: 0
};

let powerBar = { value: 0.35, dir: 1, speed: 1.35 };
let activeCombo = null;
let matchStats = { elapsed: 0, combosDefended: 0, perfectThrows: 0 };
let victoryTimeout = null;

// ============================================================================
// Utilitários de Lobby e Sincronização
// ============================================================================
function sanitizeName(raw) {
  const cleaned = String(raw || '')
    .replace(/[<>&"'`]/g, '')
    .trim()
    .slice(0, 14);
  return cleaned || 'Jogador';
}

function getHumanCount() {
  return players.filter((p) => p.socketId !== null).length;
}

function cancelAutoStart() {
  if (autoStartTimer) {
    clearInterval(autoStartTimer);
    autoStartTimer = null;
    autoStartSeconds = 0;
  }
}

function checkAutoStart() {
  if (gamePhase !== 'lobby') return;
  const humans = getHumanCount();
  if (humans === 6 && !autoStartTimer) {
    autoStartSeconds = 3;
    broadcastLobbyState();
    autoStartTimer = setInterval(() => {
      if (gamePhase !== 'lobby' || getHumanCount() < 6) {
        cancelAutoStart();
        broadcastLobbyState();
        return;
      }
      autoStartSeconds--;
      if (autoStartSeconds <= 0) {
        cancelAutoStart();
        startMatch();
      } else {
        broadcastLobbyState();
      }
    }, 1000);
  } else if (humans < 6 && autoStartTimer) {
    cancelAutoStart();
    broadcastLobbyState();
  }
}

function buildLobbyPayload() {
  return {
    gamePhase,
    autoStartSeconds,
    humanCount: getHumanCount(),
    slots: players.map((p) => ({
      id: p.id,
      label: p.label,
      team: p.team,
      occupied: p.socketId !== null,
      name: p.socketId ? p.name : (p.isBot ? p.name : ''),
      isBot: p.isBot
    }))
  };
}

function broadcastLobbyState() {
  io.emit('lobby:state', buildLobbyPayload());
}

function emitGameEvent(type, payload = {}) {
  io.emit('game:event', { type, ...payload });
}

function buildGameSnapshot() {
  return {
    phase: gamePhase,
    elapsed: Number(matchStats.elapsed.toFixed(1)),
    players: players.map((p) => ({
      id: p.id,
      label: p.label,
      name: p.name || p.label,
      team: p.team,
      isBot: p.isBot,
      connected: p.socketId !== null,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round(p.vx),
      vy: Math.round(p.vy),
      state: p.state,
      graveSlot: p.graveSlot,
      facing: p.facing,
      walkPhase: Math.round(p.walkPhase * 100) / 100,
      throwAnim: Math.round(p.throwAnim * 100) / 100,
      catchAnim: Math.round(p.catchAnim * 100) / 100,
      aimX: Math.round(p.input.aimX),
      aimY: Math.round(p.input.aimY)
    })),
    ball: {
      x: Math.round(ball.x * 10) / 10,
      y: Math.round(ball.y * 10) / 10,
      vx: Math.round(ball.vx),
      vy: Math.round(ball.vy),
      state: ball.state,
      holderId: ball.holderId,
      team: ball.team,
      live: ball.live,
      powerTier: ball.powerTier,
      spin: Math.round(ball.spin * 100) / 100
    },
    powerBar: {
      value: Math.round(powerBar.value * 1000) / 1000
    },
    combo: activeCombo && !activeCombo.failed ? {
      defenderId: activeCombo.defenderId,
      keys: activeCombo.keys,
      index: activeCombo.index,
      timer: Math.round(activeCombo.timer * 100) / 100,
      maxTimer: activeCombo.maxTimer
    } : null,
    victory: gamePhase === 'victory' ? {
      winnerTeam,
      shout: victoryShout,
      stats: {
        elapsed: Math.floor(matchStats.elapsed),
        combosDefended: matchStats.combosDefended,
        perfectThrows: matchStats.perfectThrows
      }
    } : null
  };
}

// ============================================================================
// Lógica Oficial da Partida (Física, Arremesso, Combo, Cemitério e IA)
// ============================================================================
function startMatch() {
  cancelAutoStart();
  if (victoryTimeout) {
    clearTimeout(victoryTimeout);
    victoryTimeout = null;
  }

  for (const p of players) {
    const pos = getSpawnCoords(p.id);
    p.x = pos.x;
    p.y = pos.y;
    p.vx = 0;
    p.vy = 0;
    p.state = 'alive';
    p.graveSlot = -1;
    p.graveAnim = null;
    p.facing = p.team === 'blue' ? 1 : -1;
    p.throwAnim = 0;
    p.catchAnim = 0;
    p.aiHoldTimer = 0;
    p.aiTimer = 0.4 + Math.random() * 0.6;
    p.aiTarget = { x: pos.x, y: pos.y };

    if (!p.socketId) {
      p.isBot = true;
      p.name = `Bot ${p.label}`;
    } else {
      p.isBot = false;
    }
  }

  // Escolhe portador inicial priorizando um jogador humano do time inicial
  const teamSlots = players.filter((p) => p.team === startingTeamNext);
  const firstHolder = teamSlots.find((p) => !p.isBot) || teamSlots[1] || players[0];

  ball = {
    x: firstHolder.x + (firstHolder.team === 'blue' ? 24 : -24),
    y: firstHolder.y,
    vx: 0,
    vy: 0,
    r: 12,
    state: 'held',
    holderId: firstHolder.id,
    team: firstHolder.team,
    live: false,
    powerTier: 'good',
    ignorePlayerId: -1,
    ignoreTimer: 0,
    comboTriedIds: new Set(),
    holdTime: 0,
    spin: 0
  };

  powerBar = { value: 0.25, dir: 1, speed: 1.35 };
  activeCombo = null;
  matchStats = { elapsed: 0, combosDefended: 0, perfectThrows: 0 };
  gamePhase = 'playing';

  broadcastLobbyState();
  emitGameEvent('match_start', {
    x: firstHolder.x,
    y: firstHolder.y - 44,
    team: firstHolder.team,
    holderName: firstHolder.name
  });
  io.emit('game:state', buildGameSnapshot());
}

function resetToLobby() {
  cancelAutoStart();
  if (victoryTimeout) {
    clearTimeout(victoryTimeout);
    victoryTimeout = null;
  }
  gamePhase = 'lobby';
  activeCombo = null;

  for (const p of players) {
    const pos = getSpawnCoords(p.id);
    p.x = pos.x;
    p.y = pos.y;
    p.vx = 0;
    p.vy = 0;
    p.state = 'alive';
    p.graveSlot = -1;
    p.graveAnim = null;
    if (!p.socketId) {
      p.isBot = false;
      p.name = '';
    }
  }
  broadcastLobbyState();
  io.emit('game:state', buildGameSnapshot());
}

function clampPlayerToZone(p) {
  const pad = p.r + 7;
  p.y = Math.max(COURT.y + pad, Math.min(COURT.bottom - pad, p.y));

  if (p.state === 'alive') {
    if (p.team === 'blue') {
      p.x = Math.max(COURT.leftGraveX + pad, Math.min(COURT.midX - pad, p.x));
    } else {
      p.x = Math.max(COURT.midX + pad, Math.min(COURT.rightGraveX - pad, p.x));
    }
  } else if (p.state === 'graveyard') {
    if (p.team === 'blue') {
      p.x = Math.max(COURT.rightGraveX + pad, Math.min(COURT.right - pad, p.x));
    } else {
      p.x = Math.max(COURT.x + pad, Math.min(COURT.leftGraveX - pad, p.x));
    }
  }
}

function evaluatePowerBar(val) {
  if (val >= 0.41 && val <= 0.59) {
    return { tier: 'perfect', speed: 850, spread: 0 };
  }
  if (val >= 0.24 && val <= 0.76) {
    return { tier: 'good', speed: 645, spread: 0.035 };
  }
  return { tier: 'weak', speed: 410, spread: 0.29 * (val < 0.5 ? -1 : 1) };
}

function executeThrow(holder, targetX, targetY) {
  if (gamePhase !== 'playing' || ball.state !== 'held' || ball.holderId !== holder.id) return;

  const res = evaluatePowerBar(powerBar.value);
  let angle = Math.atan2(targetY - holder.y, targetX - holder.x);
  if (res.tier === 'good') angle += (Math.random() - 0.5) * res.spread * 2;
  else if (res.tier === 'weak') angle += res.spread + (Math.random() - 0.5) * 0.1;

  ball.state = 'flying';
  ball.holderId = -1;
  ball.team = holder.team;
  ball.live = true;
  ball.powerTier = res.tier;
  ball.vx = Math.cos(angle) * res.speed;
  ball.vy = Math.sin(angle) * res.speed;
  ball.x = holder.x + Math.cos(angle) * (holder.r + ball.r + 3);
  ball.y = holder.y + Math.sin(angle) * (holder.r + ball.r + 3);
  ball.ignorePlayerId = holder.id;
  ball.ignoreTimer = 0.16;
  ball.comboTriedIds = new Set();
  ball.holdTime = 0;

  holder.throwAnim = 0.26;
  holder.facing = Math.cos(angle) >= 0 ? 1 : -1;

  if (res.tier === 'perfect') matchStats.perfectThrows++;

  emitGameEvent('throw', {
    tier: res.tier,
    x: holder.x,
    y: holder.y,
    ballX: ball.x,
    ballY: ball.y
  });
}

function generateComboKeys(count) {
  const seq = [];
  let lastCode = null;
  for (let i = 0; i < count; i++) {
    const cands = COMBO_ALPHABET.filter((k) => k.code !== lastCode);
    const pick = cands[Math.floor(Math.random() * cands.length)];
    seq.push(pick);
    lastCode = pick.code;
  }
  return seq;
}

function startDefenseCombo(defender) {
  const keyCount = ball.powerTier === 'perfect' ? 3 : 2;
  const duration = ball.powerTier === 'perfect' ? 1.55 : (ball.powerTier === 'good' ? 1.45 : 1.6);

  activeCombo = {
    defenderId: defender.id,
    keys: generateComboKeys(keyCount),
    index: 0,
    timer: duration,
    maxTimer: duration,
    grace: 0.12,
    failed: false,
    aiNextPress: 0.36 + Math.random() * 0.24,
    aiWillSucceed: Math.random() < (ball.powerTier === 'perfect' ? 0.34 : 0.48)
  };
}

function resolveComboSuccess() {
  if (!activeCombo) return;
  const def = players[activeCombo.defenderId];
  activeCombo = null;

  ball.state = 'held';
  ball.holderId = def.id;
  ball.team = def.team;
  ball.live = false;
  ball.vx = 0;
  ball.vy = 0;
  ball.holdTime = 0;
  def.catchAnim = 0.35;

  matchStats.combosDefended++;
  emitGameEvent('combo_success', {
    defenderId: def.id,
    team: def.team,
    x: def.x,
    y: def.y
  });
}

function burnPlayer(victim) {
  if (victim.state !== 'alive') return;
  activeCombo = null;

  const existingGrave = players.filter(
    (p) => p.team === victim.team && (p.state === 'graveyard' || p.state === 'moving_to_grave')
  ).length;
  const graveYs = [COURT.y + 110, COURT.midY, COURT.bottom - 110];
  const slotY = graveYs[Math.min(2, existingGrave)];
  const targetX = victim.team === 'blue'
    ? COURT.rightGraveX + COURT.graveW * 0.44
    : COURT.x + COURT.graveW * 0.56;
  const targetY = slotY;

  victim.state = 'moving_to_grave';
  victim.graveSlot = Math.min(2, existingGrave);
  victim.graveAnim = {
    sx: victim.x,
    sy: victim.y,
    tx: targetX,
    ty: targetY,
    t: 0,
    dur: 0.55
  };

  ball.state = 'loose';
  ball.holderId = -1;
  ball.live = false;
  ball.vx = -ball.vx * 0.28 + (Math.random() - 0.5) * 90;
  ball.vy = -ball.vy * 0.28 + (Math.random() - 0.5) * 90;
  ball.ignorePlayerId = victim.id;
  ball.ignoreTimer = 0.45;

  emitGameEvent('burn', {
    victimId: victim.id,
    team: victim.team,
    x: victim.x,
    y: victim.y,
    graveX: targetX,
    graveY: targetY
  });

  const remainingAlive = players.filter((p) => p.team === victim.team && p.state === 'alive').length;
  if (remainingAlive === 0) {
    const winner = victim.team === 'blue' ? 'red' : 'blue';
    victoryTimeout = setTimeout(() => {
      if (gamePhase !== 'playing') return;
      gamePhase = 'victory';
      winnerTeam = winner;
      startingTeamNext = winner === 'blue' ? 'red' : 'blue';
      victoryShout = VICTORY_SHOUTS[Math.floor(Math.random() * VICTORY_SHOUTS.length)];
      emitGameEvent('victory', { winnerTeam, shout: victoryShout });
      broadcastLobbyState();
      io.emit('game:state', buildGameSnapshot());
    }, 650);
  }
}

function updateBot(p, dt) {
  const isBlue = p.team === 'blue';
  const myMinX = isBlue ? COURT.leftGraveX : COURT.midX;
  const myMaxX = isBlue ? COURT.midX : COURT.rightGraveX;

  if (ball.state === 'held' && ball.holderId === p.id) {
    p.aiHoldTimer += dt;
    const attackX = p.state === 'alive'
      ? (isBlue ? COURT.midX - 95 : COURT.midX + 95)
      : p.x;
    const dx = attackX - p.x;
    p.vx = Math.abs(dx) > 14 ? Math.sign(dx) * p.speed * 0.62 : 0;
    p.vy = Math.sin(matchStats.elapsed * 2.8 + p.id) * 80;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayerToZone(p);

    const enemyAlive = players.filter((op) => op.team !== p.team && op.state === 'alive');
    const target = enemyAlive[Math.floor(Math.random() * enemyAlive.length)] || players[0];
    p.input.aimX = target.x;
    p.input.aimY = target.y;

    const meterClose = Math.abs(powerBar.value - 0.5) < 0.14;
    if (p.aiHoldTimer > 0.78 && (meterClose || p.aiHoldTimer > 1.75)) {
      p.aiHoldTimer = 0;
      const aimX = target.x + target.vx * 0.2 + (Math.random() - 0.5) * 34;
      const aimY = target.y + target.vy * 0.2 + (Math.random() - 0.5) * 34;
      executeThrow(p, aimX, aimY);
    }
    return;
  }

  p.aiHoldTimer = 0;

  // Corre atrás de bola solta na sua zona (ou no seu cemitério)
  const ballInMyZone = p.state === 'alive'
    ? (ball.x >= myMinX - 16 && ball.x <= myMaxX + 16)
    : (isBlue ? ball.x >= COURT.rightGraveX - 18 : ball.x <= COURT.leftGraveX + 18);

  if (ball.state === 'loose' && ballInMyZone) {
    const dx = ball.x - p.x;
    const dy = ball.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    p.vx = (dx / d) * p.speed * 0.9;
    p.vy = (dy / d) * p.speed * 0.9;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayerToZone(p);
    return;
  }

  // Tenta desviar de bola viva inimiga vindo na sua direção
  if (ball.state === 'flying' && ball.live && ball.team !== p.team && p.state === 'alive') {
    const toPx = p.x - ball.x;
    const toPy = p.y - ball.y;
    const bSp = Math.hypot(ball.vx, ball.vy) || 1;
    const bdx = ball.vx / bSp;
    const bdy = ball.vy / bSp;
    const proj = toPx * bdx + toPy * bdy;
    if (proj > 0 && proj < 370) {
      const perpY = toPy - bdy * proj;
      if (Math.hypot(toPx - bdx * proj, perpY) < 74) {
        p.vx = isBlue ? -35 : 35;
        p.vy = (perpY >= 0 ? 1 : -1) * p.speed * 0.88;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        clampPlayerToZone(p);
        return;
      }
    }
  }

  // Patrulha
  p.aiTimer -= dt;
  if (p.aiTimer <= 0) {
    p.aiTimer = 0.75 + Math.random() * 1.1;
    if (p.state === 'alive') {
      p.aiTarget = {
        x: myMinX + 55 + Math.random() * (myMaxX - myMinX - 110),
        y: COURT.y + 55 + Math.random() * (COURT.h - 110)
      };
    } else {
      p.aiTarget = {
        x: isBlue ? COURT.rightGraveX + COURT.graveW * 0.5 : COURT.x + COURT.graveW * 0.5,
        y: COURT.y + 65 + Math.random() * (COURT.h - 130)
      };
    }
  }

  const dx = p.aiTarget.x - p.x;
  const dy = p.aiTarget.y - p.y;
  const d = Math.hypot(dx, dy);
  if (d > 14) {
    p.vx = (dx / d) * p.speed * 0.6;
    p.vy = (dy / d) * p.speed * 0.6;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  } else {
    p.vx = 0;
    p.vy = 0;
  }
  clampPlayerToZone(p);
}

function updateHuman(p, dt) {
  let ix = 0;
  let iy = 0;
  if (p.input.up) iy -= 1;
  if (p.input.down) iy += 1;
  if (p.input.left) ix -= 1;
  if (p.input.right) ix += 1;

  const len = Math.hypot(ix, iy);
  if (len > 0) {
    ix /= len;
    iy /= len;
  }

  const moveMult = (ball.state === 'held' && ball.holderId === p.id) ? 0.86 : 1.0;
  p.vx = ix * p.speed * moveMult;
  p.vy = iy * p.speed * moveMult;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  clampPlayerToZone(p);
}

function updateBall(dt, dtReal) {
  if (ball.ignoreTimer > 0) {
    ball.ignoreTimer = Math.max(0, ball.ignoreTimer - dtReal);
    if (ball.ignoreTimer === 0) ball.ignorePlayerId = -1;
  }

  if (ball.state === 'held' && ball.holderId >= 0) {
    const h = players[ball.holderId];
    const ang = Math.atan2(h.input.aimY - h.y, h.input.aimX - h.x);
    ball.x = h.x + Math.cos(ang) * (h.r + 7);
    ball.y = h.y + Math.sin(ang) * (h.r + 7);
    return;
  }

  let holdAtImpact = false;
  if (activeCombo && !activeCombo.failed) {
    const def = players[activeCombo.defenderId];
    if (Math.hypot(def.x - ball.x, def.y - ball.y) <= def.r + ball.r + 16) {
      holdAtImpact = true;
    }
  }

  if (!holdAtImpact) {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.spin += Math.hypot(ball.vx, ball.vy) * dt * 0.04;
    const friction = ball.state === 'flying' ? Math.pow(0.86, dt) : Math.pow(0.28, dt);
    ball.vx *= friction;
    ball.vy *= friction;
  }

  const speed = Math.hypot(ball.vx, ball.vy);
  if (ball.state === 'flying' && speed < 155) {
    ball.state = 'loose';
    ball.live = false;
    activeCombo = null;
  }

  // Rebotes suaves e previsíveis nas bordas (nunca trava fora da quadra)
  const minX = COURT.x + ball.r + 3;
  const maxX = COURT.right - ball.r - 3;
  const minY = COURT.y + ball.r + 3;
  const maxY = COURT.bottom - ball.r - 3;
  let bounced = false;

  if (ball.x < minX) { ball.x = minX + 1; ball.vx = Math.abs(ball.vx) * 0.66; bounced = true; }
  else if (ball.x > maxX) { ball.x = maxX - 1; ball.vx = -Math.abs(ball.vx) * 0.66; bounced = true; }
  if (ball.y < minY) { ball.y = minY + 1; ball.vy = Math.abs(ball.vy) * 0.66; bounced = true; }
  else if (ball.y > maxY) { ball.y = maxY - 1; ball.vy = -Math.abs(ball.vy) * 0.66; bounced = true; }

  if (bounced) {
    ball.live = false;
    ball.state = 'loose';
    activeCombo = null;
    emitGameEvent('bounce', { x: ball.x, y: ball.y });
  }

  // Anti-travamento em Cemitério ainda vazio
  if (ball.state === 'loose' && speed < 110) {
    const redInLeft = players.some((p) => p.team === 'red' && p.state === 'graveyard');
    const blueInRight = players.some((p) => p.team === 'blue' && p.state === 'graveyard');
    if (!redInLeft && ball.x < COURT.leftGraveX + 12) ball.vx += 240 * dtReal;
    if (!blueInRight && ball.x > COURT.rightGraveX - 12) ball.vx -= 240 * dtReal;
  }

  if (activeCombo) {
    const def = players[activeCombo.defenderId];
    const dot = (def.x - ball.x) * ball.vx + (def.y - ball.y) * ball.vy;
    if (dot < -25 || !ball.live) activeCombo = null;
  }

  // Disparo de combo de defesa
  if (ball.state === 'flying' && ball.live && !activeCombo) {
    let bestTarget = null;
    let bestDist = Infinity;
    const bSpeed = Math.hypot(ball.vx, ball.vy);
    if (bSpeed > 180) {
      const bdx = ball.vx / bSpeed;
      const bdy = ball.vy / bSpeed;
      for (const p of players) {
        if (p.state !== 'alive' || p.team === ball.team) continue;
        if (ball.comboTriedIds.has(p.id)) continue;
        const rx = p.x - ball.x;
        const ry = p.y - ball.y;
        const proj = rx * bdx + ry * bdy;
        if (proj < -5 || proj > 225) continue;
        const perp = Math.abs(rx * bdy - ry * bdx);
        const dist = Math.hypot(rx, ry);
        if (perp < p.r + ball.r + 32 && dist < bestDist) {
          bestDist = dist;
          bestTarget = p;
        }
      }
    }
    if (bestTarget) {
      ball.comboTriedIds.add(bestTarget.id);
      startDefenseCombo(bestTarget);
    }
  }

  // Colisão com jogadores
  for (const p of players) {
    if (p.state === 'moving_to_grave') continue;
    if (p.id === ball.ignorePlayerId && ball.ignoreTimer > 0) continue;

    const dist = Math.hypot(p.x - ball.x, p.y - ball.y);
    const reach = ball.state === 'loose' ? (p.r + ball.r + 16) : (p.r + ball.r + 3);

    if (dist <= reach) {
      if (ball.state === 'loose') {
        ball.state = 'held';
        ball.holderId = p.id;
        ball.team = p.team;
        ball.live = false;
        ball.vx = 0;
        ball.vy = 0;
        ball.holdTime = 0;
        p.catchAnim = 0.22;
        emitGameEvent('pickup', { playerId: p.id, x: p.x, y: p.y });
        return;
      }

      if (ball.state === 'flying' && ball.team === p.team) {
        ball.state = 'held';
        ball.holderId = p.id;
        ball.live = false;
        ball.vx = 0;
        ball.vy = 0;
        ball.holdTime = 0;
        p.catchAnim = 0.25;
        emitGameEvent('pass', { playerId: p.id, team: p.team, x: p.x, y: p.y });
        return;
      }

      if (ball.state === 'flying' && ball.live && ball.team !== p.team) {
        if (p.state === 'alive') {
          if (activeCombo && !activeCombo.failed && activeCombo.defenderId === p.id) return;
          burnPlayer(p);
          return;
        } else if (p.state === 'graveyard') {
          ball.state = 'held';
          ball.holderId = p.id;
          ball.team = p.team;
          ball.live = false;
          ball.vx = 0;
          ball.vy = 0;
          ball.holdTime = 0;
          p.catchAnim = 0.24;
          emitGameEvent('grave_catch', { playerId: p.id, x: p.x, y: p.y });
          return;
        }
      }
    }
  }
}

// ============================================================================
// Tick Principal (60 Hz física, 30 Hz broadcast de estado)
// ============================================================================
const TICK_RATE = 60;
const DT_FIXED = 1 / TICK_RATE;
let tickCounter = 0;

setInterval(() => {
  if (gamePhase !== 'playing') return;

  const dtReal = DT_FIXED;
  matchStats.elapsed += dtReal;

  let timeScale = 1.0;
  if (activeCombo && !activeCombo.failed) {
    timeScale = 0.16;
    activeCombo.grace = Math.max(0, activeCombo.grace - dtReal);
    activeCombo.timer -= dtReal;

    const def = players[activeCombo.defenderId];
    if (def && def.isBot) {
      activeCombo.aiNextPress -= dtReal;
      if (activeCombo.aiNextPress <= 0) {
        if (activeCombo.aiWillSucceed) {
          activeCombo.index++;
          emitGameEvent('combo_step', { step: activeCombo.index - 1, x: def.x, y: def.y });
          if (activeCombo.index >= activeCombo.keys.length) {
            resolveComboSuccess();
          } else {
            activeCombo.aiNextPress = 0.24 + Math.random() * 0.2;
          }
        } else {
          activeCombo.failed = true;
          emitGameEvent('combo_fail', { x: def.x, y: def.y });
        }
      }
    }

    if (activeCombo && activeCombo.timer <= 0) {
      const targetDef = players[activeCombo.defenderId];
      activeCombo.failed = true;
      emitGameEvent('combo_fail', { x: targetDef.x, y: targetDef.y });
    }
  }

  const dt = dtReal * timeScale;

  if (ball.state === 'held') {
    powerBar.value += powerBar.dir * powerBar.speed * dtReal;
    if (powerBar.value >= 1) { powerBar.value = 1; powerBar.dir = -1; }
    else if (powerBar.value <= 0) { powerBar.value = 0; powerBar.dir = 1; }
    ball.holdTime += dtReal;
  }

  for (const p of players) {
    if (p.throwAnim > 0) p.throwAnim = Math.max(0, p.throwAnim - dtReal);
    if (p.catchAnim > 0) p.catchAnim = Math.max(0, p.catchAnim - dtReal);

    if (p.state === 'moving_to_grave' && p.graveAnim) {
      p.graveAnim.t += dtReal;
      const u = Math.min(1, p.graveAnim.t / p.graveAnim.dur);
      const ease = 1 - Math.pow(1 - u, 3);
      p.x = p.graveAnim.sx + (p.graveAnim.tx - p.graveAnim.sx) * ease;
      p.y = p.graveAnim.sy + (p.graveAnim.ty - p.graveAnim.sy) * ease - Math.sin(u * Math.PI) * 58;
      if (u >= 1) {
        p.x = p.graveAnim.tx;
        p.y = p.graveAnim.ty;
        p.state = 'graveyard';
        p.graveAnim = null;
        clampPlayerToZone(p);
      }
      continue;
    }

    if (p.isBot) updateBot(p, dt);
    else updateHuman(p, dt);

    const sp = Math.hypot(p.vx, p.vy);
    if (sp > 10) {
      p.walkPhase += dt * (sp / 28);
      if (Math.abs(p.vx) > 12) p.facing = p.vx > 0 ? 1 : -1;
    }
  }

  // Separação suave entre aliados da mesma zona
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      if (a.state === 'moving_to_grave' || b.state === 'moving_to_grave') continue;
      if (a.state !== b.state || a.team !== b.team) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minD = a.r + b.r + 6;
      if (dist > 0.01 && dist < minD) {
        const push = (minD - dist) * 0.5;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
        clampPlayerToZone(a);
        clampPlayerToZone(b);
      }
    }
  }

  updateBall(dt, dtReal);

  tickCounter++;
  if (tickCounter % 2 === 0) {
    io.emit('game:state', buildGameSnapshot());
  }
}, 1000 / TICK_RATE);

// ============================================================================
// Eventos Socket.IO por Conexão
// ============================================================================
io.on('connection', (socket) => {
  // Envia estado atual imediatamente ao novo cliente
  socket.emit('lobby:state', buildLobbyPayload());
  socket.emit('game:state', buildGameSnapshot());

  function findMySlot() {
    return players.find((p) => p.socketId === socket.id) || null;
  }

  socket.on('lobby:join', ({ name, team }) => {
    const cleanTeam = team === 'red' ? 'red' : 'blue';
    const cleanName = sanitizeName(name);

    // Se já ocupava outro slot, libera primeiro (apenas no lobby ou vitória)
    const prev = findMySlot();
    if (prev) {
      if (prev.team === cleanTeam) {
        prev.name = cleanName;
        socket.emit('lobby:joined', { slotId: prev.id, label: prev.label, team: prev.team, name: prev.name });
        broadcastLobbyState();
        return;
      }
      prev.socketId = null;
      if (gamePhase === 'playing') {
        prev.isBot = true;
        prev.name = `Bot ${prev.label}`;
      } else {
        prev.isBot = false;
        prev.name = '';
      }
    }

    // Procura vaga humana livre no time escolhido (máximo 3 por time)
    const freeSlot = players.find((p) => p.team === cleanTeam && p.socketId === null);
    if (!freeSlot) {
      socket.emit('lobby:error', `O ${cleanTeam === 'blue' ? 'Time Azul' : 'Time Vermelho'} já está cheio (3/3)!`);
      broadcastLobbyState();
      return;
    }

    freeSlot.socketId = socket.id;
    freeSlot.name = cleanName;
    freeSlot.isBot = false;
    freeSlot.input = { up: false, down: false, left: false, right: false, aimX: COURT.midX, aimY: COURT.midY };

    socket.emit('lobby:joined', {
      slotId: freeSlot.id,
      label: freeSlot.label,
      team: freeSlot.team,
      name: freeSlot.name
    });

    broadcastLobbyState();
    io.emit('game:state', buildGameSnapshot());
    checkAutoStart();
  });

  socket.on('lobby:leave', () => {
    const slot = findMySlot();
    if (!slot) return;
    slot.socketId = null;
    if (gamePhase === 'playing') {
      slot.isBot = true;
      slot.name = `Bot ${slot.label}`;
    } else {
      slot.isBot = false;
      slot.name = '';
    }
    socket.emit('lobby:left');
    broadcastLobbyState();
    checkAutoStart();
  });

  socket.on('match:start', () => {
    if (gamePhase === 'playing') return;
    if (getHumanCount() === 0) {
      socket.emit('lobby:error', 'Entre em um time antes de iniciar a partida!');
      return;
    }
    startMatch();
  });

  socket.on('match:backToLobby', () => {
    resetToLobby();
  });

  socket.on('player:input', (data) => {
    const slot = findMySlot();
    if (!slot || !data) return;
    slot.input.up = Boolean(data.up);
    slot.input.down = Boolean(data.down);
    slot.input.left = Boolean(data.left);
    slot.input.right = Boolean(data.right);
    if (typeof data.aimX === 'number' && Number.isFinite(data.aimX)) {
      slot.input.aimX = Math.max(0, Math.min(W, data.aimX));
    }
    if (typeof data.aimY === 'number' && Number.isFinite(data.aimY)) {
      slot.input.aimY = Math.max(0, Math.min(H, data.aimY));
    }
  });

  function resolveKeyboardAim(holder) {
    let ix = 0;
    let iy = 0;
    if (holder.input.up) iy -= 1;
    if (holder.input.down) iy += 1;
    if (holder.input.left) ix -= 1;
    if (holder.input.right) ix += 1;
    if (ix !== 0 || iy !== 0) {
      const len = Math.hypot(ix, iy);
      return { x: holder.x + (ix / len) * 240, y: holder.y + (iy / len) * 240 };
    }
    // Sem tecla direcional: mira automaticamente no adversário vivo mais próximo
    let nearest = null;
    let bestD = Infinity;
    for (const op of players) {
      if (op.team === holder.team || op.state !== 'alive') continue;
      const d = Math.hypot(op.x - holder.x, op.y - holder.y);
      if (d < bestD) {
        bestD = d;
        nearest = op;
      }
    }
    if (nearest) return { x: nearest.x, y: nearest.y };
    const defaultDir = holder.team === 'blue'
      ? (holder.state === 'graveyard' ? -1 : 1)
      : (holder.state === 'graveyard' ? 1 : -1);
    return { x: holder.x + defaultDir * 240, y: holder.y };
  }

  socket.on('player:throw', (data) => {
    const slot = findMySlot();
    if (!slot || gamePhase !== 'playing') return;
    if (ball.state !== 'held' || ball.holderId !== slot.id) return;
    let tx;
    let ty;
    if (data && data.useKeyboardAim) {
      const target = resolveKeyboardAim(slot);
      tx = target.x;
      ty = target.y;
    } else if (data && typeof data.aimX === 'number' && Number.isFinite(data.aimX) && typeof data.aimY === 'number' && Number.isFinite(data.aimY)) {
      tx = data.aimX;
      ty = data.aimY;
    } else {
      const target = resolveKeyboardAim(slot);
      tx = target.x;
      ty = target.y;
    }
    executeThrow(slot, tx, ty);
  });

  socket.on('player:comboKey', ({ code }) => {
    const slot = findMySlot();
    if (!slot || gamePhase !== 'playing') return;
    if (!activeCombo || activeCombo.failed || activeCombo.grace > 0) return;
    if (activeCombo.defenderId !== slot.id) return;

    const isQuickClick = code === 'COMBO_CLICK';
    if (!isQuickClick && !COMBO_CODES.has(code)) return;

    const expected = activeCombo.keys[activeCombo.index];
    if (isQuickClick || code === expected.code) {
      activeCombo.index++;
      emitGameEvent('combo_step', { step: activeCombo.index - 1, x: slot.x, y: slot.y });
      if (activeCombo.index >= activeCombo.keys.length) {
        resolveComboSuccess();
      }
    } else {
      activeCombo.failed = true;
      emitGameEvent('combo_fail', { x: slot.x, y: slot.y });
    }
  });

  socket.on('disconnect', () => {
    const slot = findMySlot();
    if (!slot) return;
    slot.socketId = null;

    if (gamePhase === 'playing') {
      slot.isBot = true;
      slot.name = `Bot ${slot.label}`;
      slot.input = { up: false, down: false, left: false, right: false, aimX: COURT.midX, aimY: COURT.midY };
      if (getHumanCount() === 0) {
        resetToLobby();
        return;
      }
    } else {
      slot.isBot = false;
      slot.name = '';
    }

    broadcastLobbyState();
    checkAutoStart();
  });
});

// ============================================================================
// Inicialização e Exibição Automática do IP Local na Rede (LAN)
// ============================================================================
function getLocalIPv4Addresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isV4 = net.family === 'IPv4' || net.family === 4;
      if (isV4 && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

server.listen(PORT, HOST, () => {
  const ips = getLocalIPv4Addresses();
  console.log('');
  console.log('======================================================');
  console.log('  🏐 QUEIMADA SIMULATOR — Servidor LAN Ativo! (3x3)');
  console.log('======================================================');
  console.log(`  Local:          http://localhost:${PORT}`);
  if (ips.length > 0) {
    ips.forEach((ip) => {
      console.log(`  Acesse na rede: http://${ip}:${PORT}`);
    });
  } else {
    console.log(`  Acesse na rede: http://<SEU-IP-LOCAL>:${PORT}`);
  }
  console.log('======================================================');
  console.log('  Compartilhe o link acima no mesmo Wi-Fi para jogar!');
  console.log('');
});
