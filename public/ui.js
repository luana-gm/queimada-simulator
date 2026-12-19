/* ==========================================================================
   Queimada Simulator LAN — Módulo de Interface Limpa (UI / HUD / Teclado)
   ========================================================================== */

window.QueimadaUI = (() => {
  'use strict';

  const dom = {
    lobbyOverlay: document.getElementById('lobbyOverlay'),
    victoryOverlay: document.getElementById('victoryOverlay'),
    possessionPill: document.getElementById('possessionPill'),
    netStatusEl: document.getElementById('netStatus'),
    myPlayerBadge: document.getElementById('myPlayerBadge'),
    hudBlueAlive: document.getElementById('hudBlueAlive'),
    hudRedAlive: document.getElementById('hudRedAlive'),

    joinForm: document.getElementById('joinForm'),
    playerNameInput: document.getElementById('playerNameInput'),
    pickBlueBtn: document.getElementById('pickBlueBtn'),
    pickRedBtn: document.getElementById('pickRedBtn'),
    blueCountTag: document.getElementById('blueCountTag'),
    redCountTag: document.getElementById('redCountTag'),
    btnJoinLobby: document.getElementById('btnJoinLobby'),
    lobbyErrorMsg: document.getElementById('lobbyErrorMsg'),
    lobbyStatusText: document.getElementById('lobbyStatusText'),
    blueRosterList: document.getElementById('blueRosterList'),
    redRosterList: document.getElementById('redRosterList'),

    btnStartMatch: document.getElementById('btnStartMatch'),
    btnLeaveSlot: document.getElementById('btnLeaveSlot'),
    btnWatchLive: document.getElementById('btnWatchLive'),
    btnPlayAgain: document.getElementById('btnPlayAgain'),
    btnBackToLobby: document.getElementById('btnBackToLobby'),
    btnSound: document.getElementById('btnSound'),
    btnLobbyTop: document.getElementById('btnLobbyTop'),

    winnerTeamLabel: document.getElementById('winnerTeamLabel'),
    victoryShoutEl: document.getElementById('victoryShout'),
    statTimeEl: document.getElementById('statTime'),
    statCombosEl: document.getElementById('statCombos'),
    statPerfectsEl: document.getElementById('statPerfects'),

    playerBlockEls: Array.from(document.querySelectorAll('.player-block'))
  };

  let selectedTeam = 'blue';
  let handlers = null;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function selectTeam(team) {
    selectedTeam = team === 'red' ? 'red' : 'blue';
    dom.pickBlueBtn.classList.toggle('active', selectedTeam === 'blue');
    dom.pickRedBtn.classList.toggle('active', selectedTeam === 'red');
  }

  function setConnectionState(online) {
    if (online) {
      dom.netStatusEl.className = 'net-dot online';
      dom.netStatusEl.title = 'Online (LAN)';
    } else {
      dom.netStatusEl.className = 'net-dot offline';
      dom.netStatusEl.title = 'Desconectado';
      dom.possessionPill.textContent = 'Reconectando...';
      dom.possessionPill.className = 'possession-pill';
    }
  }

  function showLobbyError(msg) {
    dom.lobbyErrorMsg.textContent = msg;
    dom.lobbyErrorMsg.classList.remove('hidden');
  }

  function clearLobbyError() {
    dom.lobbyErrorMsg.classList.add('hidden');
  }

  function setJoinedState(info) {
    clearLobbyError();
    if (info) {
      dom.myPlayerBadge.textContent = `★ ${info.name} (${info.label})`;
      dom.myPlayerBadge.style.background = info.team === 'blue' ? '#dbeafe' : '#fee2e2';
      dom.myPlayerBadge.classList.remove('hidden');
      dom.btnJoinLobby.textContent = 'Trocar';
      dom.btnLeaveSlot.classList.remove('hidden');
      setTimeout(() => {
        if (!dom.lobbyOverlay.classList.contains('hidden') && !dom.btnStartMatch.disabled) {
          dom.btnStartMatch.focus();
        }
      }, 30);
    } else {
      dom.myPlayerBadge.classList.add('hidden');
      dom.btnJoinLobby.textContent = 'Entrar';
      dom.btnLeaveSlot.classList.add('hidden');
    }
  }

  function renderLobby(lobby, mySlotId, myTeam) {
    const blueSlots = lobby.slots.filter((s) => s.team === 'blue');
    const redSlots = lobby.slots.filter((s) => s.team === 'red');
    const blueHumans = blueSlots.filter((s) => s.occupied).length;
    const redHumans = redSlots.filter((s) => s.occupied).length;

    dom.blueCountTag.textContent = String(blueHumans);
    dom.redCountTag.textContent = String(redHumans);

    dom.pickBlueBtn.disabled = blueHumans >= 3 && myTeam !== 'blue';
    dom.pickRedBtn.disabled = redHumans >= 3 && myTeam !== 'red';

    if (selectedTeam === 'blue' && dom.pickBlueBtn.disabled && !dom.pickRedBtn.disabled) {
      selectTeam('red');
    } else if (selectedTeam === 'red' && dom.pickRedBtn.disabled && !dom.pickBlueBtn.disabled) {
      selectTeam('blue');
    }

    function buildListHtml(slots) {
      return slots.map((s) => {
        const isMe = s.id === mySlotId;
        const cls = s.occupied ? (isMe ? 'roster-slot is-me' : 'roster-slot') : 'roster-slot empty';
        const displayName = s.occupied ? escapeHtml(s.name) : '—';
        const badge = isMe ? '<span class="you-pill">VOCÊ</span>' : (s.occupied ? '<span>✓</span>' : '<span>🤖</span>');
        return `<li class="${cls}"><span><span class="slot-tag ${s.team}">${s.label}</span>${displayName}</span>${badge}</li>`;
      }).join('');
    }

    dom.blueRosterList.innerHTML = buildListHtml(blueSlots);
    dom.redRosterList.innerHTML = buildListHtml(redSlots);

    if (lobby.autoStartSeconds > 0) {
      dom.lobbyStatusText.textContent = `6/6 prontos • Começando em ${lobby.autoStartSeconds}...`;
    } else if (lobby.gamePhase === 'playing') {
      dom.lobbyStatusText.textContent = 'Partida ao vivo • Entre ou assista';
    } else {
      dom.lobbyStatusText.textContent = `Área Verde do NAC • ${lobby.humanCount}/6 na sala`;
    }

    dom.btnStartMatch.disabled = lobby.humanCount === 0 || lobby.gamePhase === 'playing';
    dom.btnStartMatch.textContent = lobby.autoStartSeconds > 0
      ? `▶ Começando (${lobby.autoStartSeconds})`
      : '▶ Jogar';

    if (lobby.gamePhase === 'playing') {
      dom.btnWatchLive.classList.remove('hidden');
    } else {
      dom.btnWatchLive.classList.add('hidden');
    }
  }

  function syncPhaseOverlays(phase, mySlotId, spectatingLive, victoryData, onVictoryShown) {
    if (phase === 'playing') {
      dom.victoryOverlay.classList.add('hidden');
      if (mySlotId !== null || spectatingLive) {
        dom.lobbyOverlay.classList.add('hidden');
      } else {
        dom.lobbyOverlay.classList.remove('hidden');
        dom.btnWatchLive.classList.remove('hidden');
      }
    } else if (phase === 'victory') {
      dom.lobbyOverlay.classList.add('hidden');
      const wasHidden = dom.victoryOverlay.classList.contains('hidden');
      dom.victoryOverlay.classList.remove('hidden');
      if (wasHidden && victoryData) {
        updateVictoryModal(victoryData);
        if (onVictoryShown) onVictoryShown();
        setTimeout(() => dom.btnPlayAgain.focus(), 40);
      }
    } else {
      dom.victoryOverlay.classList.add('hidden');
      dom.lobbyOverlay.classList.remove('hidden');
      dom.btnWatchLive.classList.add('hidden');
    }
  }

  function updateVictoryModal(v) {
    dom.winnerTeamLabel.textContent = v.winnerTeam === 'blue' ? 'TIME AZUL' : 'TIME VERMELHO';
    dom.winnerTeamLabel.className = `winner-team-badge ${v.winnerTeam}`;
    dom.victoryShoutEl.textContent = v.shout || 'OLÉÉÉ!';
    const mins = Math.floor(v.stats.elapsed / 60);
    const secs = Math.floor(v.stats.elapsed % 60);
    dom.statTimeEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    dom.statCombosEl.textContent = String(v.stats.combosDefended);
    dom.statPerfectsEl.textContent = String(v.stats.perfectThrows);
  }

  function syncScoreboard(snap, mySlotId) {
    let blueAlive = 0;
    let redAlive = 0;

    snap.players.forEach((p, idx) => {
      const el = dom.playerBlockEls[idx];
      if (!el) return;
      const isAlive = p.state === 'alive';
      if (isAlive) {
        if (p.team === 'blue') blueAlive++;
        else redAlive++;
      }
      const isHolder = snap.ball.state === 'held' && snap.ball.holderId === p.id;
      el.classList.toggle('alive', isAlive);
      el.classList.toggle('graveyard', !isAlive);
      el.classList.toggle('has-ball', isHolder);
      el.classList.toggle('is-me', p.id === mySlotId);

      const nameEl = el.querySelector('.pb-name');
      const badgeEl = el.querySelector('.pb-badge');
      if (nameEl) nameEl.textContent = p.name || p.label;
      if (badgeEl) {
        if (!isAlive) badgeEl.textContent = '🪦';
        else if (isHolder) badgeEl.textContent = '🏐';
        else badgeEl.textContent = '';
      }
    });

    dom.hudBlueAlive.textContent = String(blueAlive);
    dom.hudRedAlive.textContent = String(redAlive);
  }

  function updatePossessionBanner(snap, mySlotId) {
    if (snap.phase === 'victory' && snap.victory) {
      const tName = snap.victory.winnerTeam === 'blue' ? 'Time Azul' : 'Time Vermelho';
      dom.possessionPill.textContent = `🏆 ${tName}`;
      dom.possessionPill.className = `possession-pill team-${snap.victory.winnerTeam}`;
      return;
    }
    if (snap.phase !== 'playing') {
      dom.possessionPill.textContent = 'Lobby';
      dom.possessionPill.className = 'possession-pill';
      return;
    }
    if (snap.ball.state === 'held' && snap.ball.holderId >= 0) {
      const h = snap.players[snap.ball.holderId];
      dom.possessionPill.textContent = h.id === mySlotId ? '🏐 Sua vez!' : `🏐 ${h.name}`;
      dom.possessionPill.className = `possession-pill team-${h.team}`;
    } else if (snap.ball.state === 'flying') {
      dom.possessionPill.textContent = '⚡ Em jogo';
      dom.possessionPill.className = 'possession-pill';
    } else {
      dom.possessionPill.textContent = '🏐 Bola solta';
      dom.possessionPill.className = 'possession-pill';
    }
  }

  function setSoundLabel(enabled) {
    dom.btnSound.textContent = enabled ? '🔊' : '🔇';
  }

  function init(callbacks) {
    handlers = callbacks;

    setTimeout(() => {
      if (!dom.lobbyOverlay.classList.contains('hidden')) {
        dom.playerNameInput.focus();
      }
    }, 60);

    dom.pickBlueBtn.addEventListener('click', () => {
      handlers.onUiClick();
      selectTeam('blue');
    });

    dom.pickRedBtn.addEventListener('click', () => {
      handlers.onUiClick();
      selectTeam('red');
    });

    dom.joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = dom.playerNameInput.value.trim();
      if (!name) {
        showLobbyError('Digite seu nome.');
        dom.playerNameInput.focus();
        return;
      }
      handlers.onJoin(name, selectedTeam);
    });

    dom.btnLeaveSlot.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onLeave();
      dom.playerNameInput.focus();
    });

    dom.btnWatchLive.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onWatchLive();
    });

    dom.btnStartMatch.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onStartMatch();
    });

    dom.btnPlayAgain.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onStartMatch();
    });

    dom.btnBackToLobby.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onBackToLobby();
    });

    dom.btnLobbyTop.addEventListener('click', () => {
      handlers.onUiClick();
      handlers.onTopLobbyClick();
    });

    dom.btnSound.addEventListener('click', () => {
      handlers.onToggleSound();
    });

    // Navegação completa por teclado no Lobby e Vitória
    window.addEventListener('keydown', (e) => {
      const inLobby = !dom.lobbyOverlay.classList.contains('hidden');
      const inVictory = !dom.victoryOverlay.classList.contains('hidden');
      const typingName = document.activeElement === dom.playerNameInput;

      if (inLobby) {
        if (!typingName) {
          if (e.code === 'ArrowLeft' || e.code === 'KeyA' || e.code === 'Digit1') {
            if (!dom.pickBlueBtn.disabled) {
              e.preventDefault();
              handlers.onUiClick();
              selectTeam('blue');
            }
          } else if (e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'Digit2') {
            if (!dom.pickRedBtn.disabled) {
              e.preventDefault();
              handlers.onUiClick();
              selectTeam('red');
            }
          } else if (e.code === 'Enter' && handlers.isJoined() && !dom.btnStartMatch.disabled) {
            if (document.activeElement !== dom.btnLeaveSlot && document.activeElement !== dom.btnJoinLobby) {
              e.preventDefault();
              handlers.onUiClick();
              handlers.onStartMatch();
            }
          } else if (e.code === 'Escape' && handlers.isJoined()) {
            e.preventDefault();
            handlers.onUiClick();
            handlers.onLeave();
            dom.playerNameInput.focus();
          }
        } else if (e.code === 'ArrowDown') {
          e.preventDefault();
          selectTeam(selectedTeam === 'blue' ? 'red' : 'blue');
        }
      } else if (inVictory) {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handlers.onUiClick();
          handlers.onStartMatch();
        } else if (e.code === 'Escape') {
          e.preventDefault();
          handlers.onUiClick();
          handlers.onBackToLobby();
        }
      }
    });
  }

  return {
    init,
    isTypingName: () => document.activeElement === dom.playerNameInput,
    setConnectionState,
    showLobbyError,
    clearLobbyError,
    setJoinedState,
    renderLobby,
    syncPhaseOverlays,
    syncScoreboard,
    updatePossessionBanner,
    setSoundLabel
  };
})();
