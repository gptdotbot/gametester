(() => {
  "use strict";

  const canvas = document.getElementById("arcade-canvas");
  const ctx = canvas.getContext("2d");
  const pauseOverlay = document.getElementById("pause-overlay");
  const scoreLabel = document.getElementById("score-label");
  const highscoreLabel = document.getElementById("highscore-label");

  // ---- Sabit dünya (mantıksal koordinatlar) ------------------------------
  const WORLD_W = 480;
  const WORLD_H = 300;
  const PLAYER_START = { x: 100, y: 200 };
  const PLAYER_RADIUS = 12;
  const PLAYER_SPEED = 180; // px / saniye
  const TARGET_RADIUS = 14;
  const HIT_RADIUS = 22;
  const HIGHSCORE_KEY = "keyboard-arcade-highscore";

  // Deterministik hedef listesi (ilk hedef: 220,200)
  const TARGETS = [
    { x: 220, y: 200 },
    { x: 360, y: 120 },
    { x: 340, y: 250 },
    { x: 100, y: 80 },
    { x: 60, y: 250 },
    { x: 400, y: 60 },
    { x: 240, y: 200 },
    { x: 420, y: 260 },
  ];

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  function readHighScore() {
    try {
      const raw = window.localStorage.getItem(HIGHSCORE_KEY);
      const value = Number.parseInt(raw ?? "0", 10);
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  function writeHighScore(value) {
    try {
      window.localStorage.setItem(HIGHSCORE_KEY, String(value));
    } catch {
      /* localStorage kullanılamıyorsa sessizce devam et */
    }
  }

  const state = {
    screen: "playing", // playing | paused
    paused: false,
    score: 0,
    highScore: readHighScore(),
    player: { x: PLAYER_START.x, y: PLAYER_START.y },
    targetIndex: 0,
  };

  const held = new Set();

  const KEY_DIRECTIONS = {
    arrowleft: "left",
    a: "left",
    arrowright: "right",
    d: "right",
    arrowup: "up",
    w: "up",
    arrowdown: "down",
    s: "down",
  };

  const PREVENT_KEYS = new Set([
    "ArrowLeft",
    "ArrowRight",
    "ArrowUp",
    "ArrowDown",
    " ",
    "Spacebar",
  ]);

  function setPaused(paused) {
    state.paused = paused;
    state.screen = paused ? "paused" : "playing";
    pauseOverlay.hidden = !paused;
  }

  function restart() {
    state.score = 0;
    state.player.x = PLAYER_START.x;
    state.player.y = PLAYER_START.y;
    state.targetIndex = 0;
    held.clear();
    setPaused(false);
    updateHud(true);
  }

  window.addEventListener("keydown", (e) => {
    const key = e.key;
    const lower = key.toLowerCase();

    if (PREVENT_KEYS.has(key)) e.preventDefault();

    if (lower === "p" || key === "Escape") {
      if (!e.repeat) {
        e.preventDefault();
        setPaused(!state.paused);
      }
      return;
    }

    if (lower === "r") {
      if (!e.repeat) {
        e.preventDefault();
        restart();
      }
      return;
    }

    const dir = KEY_DIRECTIONS[lower];
    if (dir) {
      if (PREVENT_KEYS.has(key)) e.preventDefault();
      held.add(dir);
    }
  });

  window.addEventListener("keyup", (e) => {
    const lower = e.key.toLowerCase();
    const dir = KEY_DIRECTIONS[lower];
    if (dir) held.delete(dir);
  });

  window.addEventListener("blur", () => {
    held.clear();
  });

  function update(dt) {
    if (state.paused) return;

    let dx = 0;
    let dy = 0;
    if (held.has("left")) dx -= 1;
    if (held.has("right")) dx += 1;
    if (held.has("up")) dy -= 1;
    if (held.has("down")) dy += 1;

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      state.player.x += (dx / len) * PLAYER_SPEED * dt;
      state.player.y += (dy / len) * PLAYER_SPEED * dt;
    }

    state.player.x = clamp(
      state.player.x,
      PLAYER_RADIUS + 4,
      WORLD_W - PLAYER_RADIUS - 4,
    );
    state.player.y = clamp(
      state.player.y,
      PLAYER_RADIUS + 4,
      WORLD_H - PLAYER_RADIUS - 4,
    );

    const target = TARGETS[state.targetIndex];
    const d = Math.hypot(state.player.x - target.x, state.player.y - target.y);
    if (d <= HIT_RADIUS) {
      state.score += 10;
      state.targetIndex = (state.targetIndex + 1) % TARGETS.length;
      if (state.score > state.highScore) {
        state.highScore = state.score;
        writeHighScore(state.highScore);
      }
      updateHud(true);
    }
  }

  // ---- Çizim -------------------------------------------------------------
  let cssW = 0;
  let cssH = 0;
  let dpr = 1;

  function syncCanvas() {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const ndpr = Math.min(window.devicePixelRatio || 1, 3);
    if (w > 0 && h > 0 && (Math.abs(w - cssW) > 0.5 || Math.abs(h - cssH) > 0.5 || ndpr !== dpr)) {
      cssW = w;
      cssH = h;
      dpr = ndpr;
      canvas.width = Math.max(1, Math.round(w * ndpr));
      canvas.height = Math.max(1, Math.round(h * ndpr));
    }
  }

  function roundRectPath(context, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    context.beginPath();
    context.moveTo(x + radius, y);
    context.arcTo(x + w, y, x + w, y + h, radius);
    context.arcTo(x + w, y + h, x, y + h, radius);
    context.arcTo(x, y + h, x, y, radius);
    context.arcTo(x, y, x + w, y, radius);
    context.closePath();
  }

  function draw(time) {
    syncCanvas();
    const w = cssW || 480;
    const h = cssH || 300;
    const scale = Math.min(w / WORLD_W, h / WORLD_H);
    const offsetX = (w - WORLD_W * scale) / 2;
    const offsetY = (h - WORLD_H * scale) / 2;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0c141f";
    ctx.fillRect(0, 0, w, h);

    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY);

    // Dünya arka planı
    const bg = ctx.createLinearGradient(0, 0, WORLD_W, WORLD_H);
    bg.addColorStop(0, "#102033");
    bg.addColorStop(1, "#15142d");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    // Izgara
    ctx.strokeStyle = "rgba(159, 176, 196, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= WORLD_W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, WORLD_H);
      ctx.stroke();
    }
    for (let y = 0; y <= WORLD_H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(WORLD_W, y);
      ctx.stroke();
    }

    // Çerçeve
    ctx.strokeStyle = "rgba(74, 222, 128, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, WORLD_W - 4, WORLD_H - 4);

    // Hedef
    const target = TARGETS[state.targetIndex];
    const pulse = 1 + Math.sin((time || 0) / 260) * 0.08;
    ctx.save();
    ctx.shadowColor = "rgba(250, 204, 21, 0.85)";
    ctx.shadowBlur = 18;
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(target.x, target.y, TARGET_RADIUS * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#78350f";
    ctx.beginPath();
    ctx.arc(target.x, target.y, TARGET_RADIUS * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(250, 204, 21, 0.55)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(target.x, target.y, TARGET_RADIUS + 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Oyuncu
    const p = state.player;
    ctx.save();
    ctx.shadowColor = "rgba(56, 189, 248, 0.8)";
    ctx.shadowBlur = 16;
    const grad = ctx.createRadialGradient(p.x - 4, p.y - 4, 2, p.x, p.y, PLAYER_RADIUS);
    grad.addColorStop(0, "#bae6fd");
    grad.addColorStop(0.45, "#38bdf8");
    grad.addColorStop(1, "#0369a1");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, PLAYER_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // HUD (dünya koordinatında)
    ctx.fillStyle = "rgba(238, 244, 251, 0.92)";
    ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(`Skor: ${state.score}`, 12, 10);
    ctx.textAlign = "right";
    ctx.fillText(`En Yüksek: ${state.highScore}`, WORLD_W - 12, 10);

    if (state.paused) {
      ctx.fillStyle = "rgba(6, 11, 18, 0.55)";
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    }
  }

  let lastHudKey = "";
  function updateHud(force) {
    const key = `${state.score}|${state.highScore}`;
    if (!force && key === lastHudKey) return;
    lastHudKey = key;
    scoreLabel.textContent = `Skor: ${state.score}`;
    highscoreLabel.textContent = `En Yüksek: ${state.highScore}`;
  }

  // ---- Ana döngü ---------------------------------------------------------
  let lastTime = 0;
  let rafId = 0;

  function loop(now) {
    if (!lastTime) lastTime = now;
    const dt = clamp((now - lastTime) / 1000, 0, 0.05);
    lastTime = now;

    update(dt);
    draw(now);
    updateHud(false);

    rafId = window.requestAnimationFrame(loop);
  }

  // ---- Probe (read-only snapshot) ---------------------------------------
  function nextDirectionKey() {
    const target = TARGETS[state.targetIndex];
    const dx = target.x - state.player.x;
    const dy = target.y - state.player.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx >= 0 ? "ArrowRight" : "ArrowLeft";
    }
    return dy >= 0 ? "ArrowDown" : "ArrowUp";
  }

  function computeHint() {
    if (state.paused) {
      return { kind: "press", key: "P", durationMs: 120 };
    }
    return { kind: "press", key: nextDirectionKey(), durationMs: 700 };
  }

  function snapshot() {
    return Object.freeze({
      ready: true,
      screen: state.screen,
      score: state.score,
      highScore: state.highScore,
      player: Object.freeze({ x: state.player.x, y: state.player.y }),
      paused: state.paused,
      hint: computeHint(),
    });
  }

  Object.defineProperty(window, "__GAME_QA_PROBE__", {
    get: snapshot,
    enumerable: true,
    configurable: true,
  });

  window.addEventListener("resize", syncCanvas);
  if (typeof window.ResizeObserver === "function") {
    const ro = new ResizeObserver(syncCanvas);
    ro.observe(canvas);
  }

  updateHud(true);
  syncCanvas();
  draw(0);
  rafId = window.requestAnimationFrame(loop);

  window.addEventListener("pagehide", () => {
    if (rafId) cancelAnimationFrame(rafId);
  });
})();
