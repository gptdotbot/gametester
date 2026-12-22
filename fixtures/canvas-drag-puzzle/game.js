(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const bug = params.get("bug") || "";
  const lockOverlap = bug === "lock-overlap";
  const slowNext = bug === "slow-next";
  const transitionDelayMs = slowNext ? 3000 : 0;

  const canvas = document.getElementById("puzzle-canvas");
  const ctx = canvas.getContext("2d");
  const statusEl = document.getElementById("puzzle-status");
  const nextBtn = document.getElementById("next-level-btn");

  // ---- Touch telemetry (test kanıtı için) -------------------------------
  const touchLog =
    Array.isArray(window.__GAME_QA_TOUCH_LOG__) && window.__GAME_QA_TOUCH_LOG__.length >= 0
      ? window.__GAME_QA_TOUCH_LOG__
      : (window.__GAME_QA_TOUCH_LOG__ = []);
  let touchCancelCount = 0;

  function recordTouch(type) {
    touchLog.push(type);
    while (touchLog.length > 50) touchLog.shift();
    if (type === "touchcancel") touchCancelCount += 1;
  }

  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    canvas.addEventListener(
      type,
      () => {
        recordTouch(type);
      },
      { passive: true },
    );
  }

  // ---- Geometry (canvas'a göre normalize [0..1] birimler) ----------------
  const LEVEL1_GRID = { x: 0.1, y: 0.1, g: 0.8 };
  const LEVEL2_GRID = { x: 0.07, y: 0.19, g: 0.62 };
  const CELL1 = LEVEL1_GRID.g / 3;
  const CELL2 = LEVEL2_GRID.g / 3;
  const GATE = { x: 0.73, w: 0.2 };

  function cellCenter(col, row, level) {
    const grid = level === 2 ? LEVEL2_GRID : LEVEL1_GRID;
    const cell = grid.g / 3;
    return { x: grid.x + (col + 0.5) * cell, y: grid.y + (row + 0.5) * cell };
  }

  function gateGeometry(id) {
    const grid = LEVEL2_GRID;
    const h = grid.g * 0.32;
    const cy = grid.y + grid.g * (id === "upper" ? 0.25 : 0.75);
    return {
      id,
      color: id === "upper" ? "#22c55e" : "#f97316",
      x: GATE.x,
      y: cy - h / 2,
      w: GATE.w,
      h,
      cx: GATE.x + GATE.w / 2,
      cy,
    };
  }

  function gateAtPoint(pos) {
    const expand = 0.03;
    for (const id of ["upper", "lower"]) {
      const g = gateGeometry(id);
      if (
        pos.x >= g.x - expand &&
        pos.x <= g.x + g.w + expand &&
        pos.y >= g.y - expand &&
        pos.y <= g.y + g.h + expand
      ) {
        return id;
      }
    }
    return null;
  }

  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  // ---- Oyun durumu -------------------------------------------------------
  const state = {
    screen: "level1", // level1 | solved | level2 | complete
    level: 1,
    solved: false,
    transitioning: false,
    pieces: [],
  };

  let loadTimer = null;

  function makePiece(def) {
    return {
      id: def.id,
      color: def.color,
      col: def.col,
      row: def.row,
      targetCol: def.targetCol,
      targetRow: def.targetRow,
      gateId: def.gateId || null,
      placed: false,
      dragging: false,
      pos: { x: 0, y: 0 },
      startPos: { x: 0, y: 0 },
    };
  }

  function setupLevel1() {
    state.level = 1;
    state.screen = "level1";
    state.solved = false;
    state.transitioning = false;
    state.pieces = [
      makePiece({ id: "red", color: "#ef4444", col: 0, row: 0, targetCol: 2, targetRow: 2 }),
      makePiece({ id: "blue", color: "#3b82f6", col: 2, row: 0, targetCol: 0, targetRow: 2 }),
    ];
    for (const p of state.pieces) {
      p.pos = cellCenter(p.col, p.row, 1);
      p.startPos = { ...p.pos };
    }
    dragPiece = null;
    activePointer = null;
    nextBtn.hidden = true;
    statusEl.textContent = "Parçaları hedef hücrelere sürükle.";
  }

  function setupLevel2() {
    state.level = 2;
    state.screen = "level2";
    state.solved = false;
    state.transitioning = false;
    state.pieces = [
      makePiece({
        id: "green",
        color: "#22c55e",
        col: 1,
        row: 1,
        targetCol: 3,
        targetRow: 0,
        gateId: "upper",
      }),
    ];
    for (const p of state.pieces) {
      p.pos = cellCenter(p.col, p.row, 2);
      p.startPos = { ...p.pos };
    }
    dragPiece = null;
    activePointer = null;
    nextBtn.hidden = true;
    statusEl.textContent = "Doğru renkteki parçayı üstteki yeşil kapıya sürükle.";
  }

  function startLevel2Transition() {
    if (state.screen !== "solved" || state.transitioning) return;
    if (transitionDelayMs > 0) {
      state.transitioning = true;
      nextBtn.hidden = true;
      statusEl.textContent = "Yükleniyor...";
      dragPiece = null;
      activePointer = null;
      loadTimer = window.setTimeout(() => {
        loadTimer = null;
        setupLevel2();
      }, transitionDelayMs);
    } else {
      setupLevel2();
    }
  }

  nextBtn.addEventListener("click", startLevel2Transition);

  // ---- Pointer (mouse + touch) sürükleme ---------------------------------
  let cssSize = 0;
  let dpr = 1;
  let activePointer = null;
  let dragPiece = null;
  let dragOffset = { x: 0, y: 0 };

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

  function canvasRect() {
    return canvas.getBoundingClientRect();
  }

  function eventToNorm(e) {
    const rect = canvasRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };
  }

  function pieceHitRadius(p) {
    const cell = state.level === 2 ? CELL2 : CELL1;
    return cell * 0.42;
  }

  function findPieceAt(pos) {
    let best = null;
    let bestDist = Infinity;
    for (let i = state.pieces.length - 1; i >= 0; i -= 1) {
      const p = state.pieces[i];
      if (p.placed) continue;
      const d = dist(pos, p.pos);
      if (d <= pieceHitRadius(p) && d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  function resetPiece(p) {
    p.placed = false;
    p.dragging = false;
    p.pos = { ...p.startPos };
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (state.screen === "complete" || state.transitioning || dragPiece) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    const pos = eventToNorm(e);
    const p = findPieceAt(pos);
    if (!p) return;
    e.preventDefault();
    dragPiece = p;
    activePointer = e.pointerId;
    p.dragging = true;
    dragOffset = { x: pos.x - p.pos.x, y: pos.y - p.pos.y };
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* setPointerCapture bazı ortamlarda desteklenmeyebilir */
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!dragPiece || e.pointerId !== activePointer) return;
    e.preventDefault();
    const pos = eventToNorm(e);
    dragPiece.pos = {
      x: clamp(pos.x - dragOffset.x, 0, 1),
      y: clamp(pos.y - dragOffset.y, 0, 1),
    };
  });

  function finishDrag() {
    if (!dragPiece) return;
    const p = dragPiece;
    dragPiece = null;
    if (activePointer !== null) {
      try {
        canvas.releasePointerCapture(activePointer);
      } catch {
        /* pointer zaten serbest olabilir */
      }
    }
    activePointer = null;
    p.dragging = false;

    if (state.level === 1) {
      const target = cellCenter(p.targetCol, p.targetRow, 1);
      if (dist(p.pos, target) <= CELL1 * 0.5) {
        p.placed = true;
        p.col = p.targetCol;
        p.row = p.targetRow;
        p.pos = { ...target };
      } else {
        p.pos = { ...p.startPos };
        statusEl.textContent = "Parça hedefe oturmadı, başlangıç hücresine döndü.";
      }
      if (state.pieces.every((piece) => piece.placed)) {
        state.screen = "solved";
        state.solved = true;
        nextBtn.hidden = false;
        statusEl.textContent = "Bulmaca Tamamlandı";
      } else if (state.pieces.some((piece) => piece.placed)) {
        statusEl.textContent = "Güzel! Kalan parçayı hedef hücresine sürükle.";
      }
    } else if (state.level === 2) {
      const gate = gateAtPoint(p.pos);
      if (gate === p.gateId) {
        const g = gateGeometry(p.gateId);
        p.placed = true;
        p.col = 3;
        p.row = 0;
        p.pos = { x: g.cx, y: g.cy };
        state.screen = "complete";
        state.solved = true;
        statusEl.textContent = "Tebrikler";
      } else if (gate) {
        resetPiece(p);
        statusEl.textContent = "Yanlış kapı! Parça başlangıç hücresine döndü.";
      } else {
        resetPiece(p);
        statusEl.textContent = "Parçayı doğru kapının üzerine bırak.";
      }
    }
  }

  canvas.addEventListener("pointerup", (e) => {
    if (!dragPiece || e.pointerId !== activePointer) return;
    e.preventDefault();
    finishDrag();
  });

  canvas.addEventListener("pointercancel", (e) => {
    if (!dragPiece || e.pointerId !== activePointer) return;
    const p = dragPiece;
    dragPiece = null;
    activePointer = null;
    resetPiece(p);
    statusEl.textContent = "Sürükleme iptal edildi.";
  });

  canvas.addEventListener("lostpointercapture", () => {
    if (dragPiece) finishDrag();
  });

  // ---- Koordinat normalizasyonu (viewport) -------------------------------
  function viewportSize() {
    return {
      w: document.documentElement.clientWidth || window.innerWidth,
      h: document.documentElement.clientHeight || window.innerHeight,
    };
  }

  function toViewportNorm(norm) {
    const rect = canvasRect();
    const vp = viewportSize();
    const vx = rect.left + norm.x * rect.width;
    const vy = rect.top + norm.y * rect.height;
    return {
      x: clamp(vx / vp.w, 0, 1),
      y: clamp(vy / vp.h, 0, 1),
    };
  }

  function buildDragHint(fromNorm, toNorm) {
    return {
      kind: "drag",
      from: toViewportNorm(fromNorm),
      to: toViewportNorm(toNorm),
      durationMs: 350,
    };
  }

  function buildTapHint(el) {
    const rect = el.getBoundingClientRect();
    const vp = viewportSize();
    return {
      kind: "tap",
      at: {
        x: clamp((rect.left + rect.width / 2) / vp.w, 0, 1),
        y: clamp((rect.top + rect.height / 2) / vp.h, 0, 1),
      },
    };
  }

  function computeHint() {
    if (state.transitioning) return null;
    if (state.screen === "solved") return buildTapHint(nextBtn);
    if (state.screen === "level1") {
      const p = state.pieces.find((piece) => !piece.placed);
      if (!p) return buildTapHint(nextBtn);
      return buildDragHint(p.pos, cellCenter(p.targetCol, p.targetRow, 1));
    }
    if (state.screen === "level2") {
      const p = state.pieces.find((piece) => !piece.placed);
      if (!p) return null;
      const g = gateGeometry(p.gateId);
      return buildDragHint(p.pos, { x: g.cx, y: g.cy });
    }
    return null;
  }

  // ---- Çizim -------------------------------------------------------------
  function syncCanvas() {
    const rect = canvasRect();
    const size = rect.width;
    const ndpr = Math.min(window.devicePixelRatio || 1, 3);
    if (size > 0 && (Math.abs(size - cssSize) > 0.5 || ndpr !== dpr)) {
      cssSize = size;
      dpr = ndpr;
      canvas.width = Math.max(1, Math.round(size * ndpr));
      canvas.height = Math.max(1, Math.round(size * ndpr));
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

  function drawLock(cx, cy, size, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = "#fbbf24";
    ctx.fillStyle = "#fbbf24";
    ctx.lineWidth = Math.max(2, size * 0.16);
    const bodyW = size * 0.9;
    const bodyH = size * 0.62;
    // Kilit gövdesi
    roundRectPath(ctx, cx - bodyW / 2, cy - bodyH * 0.1, bodyW, bodyH, size * 0.12);
    ctx.fill();
    // Kilit kancası
    ctx.beginPath();
    ctx.arc(cx, cy - bodyH * 0.1, size * 0.28, Math.PI, 0);
    ctx.stroke();
    // Anahtar deliği
    ctx.fillStyle = "#1c2333";
    ctx.beginPath();
    ctx.arc(cx, cy + bodyH * 0.15, size * 0.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBanner(text, size) {
    ctx.save();
    ctx.font = `700 ${Math.round(size * 0.06)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const metrics = ctx.measureText(text);
    const padX = size * 0.04;
    const w = Math.min(size * 0.94, metrics.width + padX * 2);
    const h = size * 0.11;
    const x = (size - w) / 2;
    const y = size * 0.012;
    roundRectPath(ctx, x, y, w, h, h / 2);
    ctx.fillStyle = "rgba(8, 15, 24, 0.86)";
    ctx.fill();
    ctx.strokeStyle = "rgba(125, 211, 252, 0.65)";
    ctx.lineWidth = Math.max(1, size * 0.004);
    ctx.stroke();
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(text, size / 2, y + h / 2 + size * 0.003);
    ctx.restore();
  }

  function draw() {
    syncCanvas();
    const size = cssSize || 420;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    // Arka plan
    const bg = ctx.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, "#152233");
    bg.addColorStop(1, "#1a1830");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    const level = state.level;

    if (level === 1) {
      const grid = LEVEL1_GRID;
      const gx = grid.x * size;
      const gy = grid.y * size;
      const g = grid.g * size;
      const cell = g / 3;

      // Hücreler
      for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          const x = gx + col * cell;
          const y = gy + row * cell;
          roundRectPath(ctx, x + 2, y + 2, cell - 4, cell - 4, cell * 0.14);
          ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
          ctx.fill();
          ctx.strokeStyle = "rgba(159, 176, 196, 0.25)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Hedef hücreler
      for (const p of state.pieces) {
        const target = cellCenter(p.targetCol, p.targetRow, 1);
        const tx = target.x * size;
        const ty = target.y * size;
        const r = cell * 0.32;
        ctx.save();
        ctx.setLineDash([cell * 0.09, cell * 0.07]);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, cell * 0.035);
        roundRectPath(ctx, tx - cell * 0.42, ty - cell * 0.42, cell * 0.84, cell * 0.84, cell * 0.14);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else {
      const grid = LEVEL2_GRID;
      const gx = grid.x * size;
      const gy = grid.y * size;
      const g = grid.g * size;
      const cell = g / 3;

      for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          const x = gx + col * cell;
          const y = gy + row * cell;
          roundRectPath(ctx, x + 2, y + 2, cell - 4, cell - 4, cell * 0.14);
          ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
          ctx.fill();
          ctx.strokeStyle = "rgba(159, 176, 196, 0.25)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Sağ kenardaki iki kapı (üst: yeşil, alt: turuncu)
      for (const id of ["upper", "lower"]) {
        const gate = gateGeometry(id);
        const x = gate.x * size;
        const y = gate.y * size;
        const w = gate.w * size;
        const h = gate.h * size;
        ctx.save();
        roundRectPath(ctx, x, y, w, h, Math.min(w, h) * 0.16);
        ctx.fillStyle = gate.color + "33";
        ctx.fill();
        ctx.strokeStyle = gate.color;
        ctx.lineWidth = Math.max(2, size * 0.009);
        ctx.stroke();
        // Kapı kolu
        ctx.fillStyle = gate.color;
        ctx.beginPath();
        ctx.arc(x + w * 0.78, y + h * 0.5, Math.max(2, size * 0.012), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.font = `700 ${Math.round(size * 0.036)}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(id === "upper" ? "ÜST" : "ALT", x + w * 0.42, y + h * 0.5);
        ctx.restore();
      }
    }

    // Parçalar (sürüklenen en üstte)
    const ordered = [...state.pieces].sort((a, b) => Number(a.dragging) - Number(b.dragging));
    for (const p of ordered) {
      const cell = level === 2 ? CELL2 : CELL1;
      const radius = cell * 0.32 * size;
      const cx = p.pos.x * size;
      const cy = p.pos.y * size;
      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
      ctx.shadowBlur = p.dragging ? size * 0.05 : size * 0.02;
      ctx.shadowOffsetY = size * 0.012;
      const grad = ctx.createRadialGradient(
        cx - radius * 0.35,
        cy - radius * 0.4,
        radius * 0.15,
        cx,
        cy,
        radius,
      );
      grad.addColorStop(0, "#ffffffcc");
      grad.addColorStop(0.28, p.color);
      grad.addColorStop(1, p.color);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.lineWidth = Math.max(2, size * 0.007);
      ctx.strokeStyle = p.dragging ? "#ffffff" : "rgba(255, 255, 255, 0.55)";
      ctx.stroke();
      if (p.placed) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(2.5, size * 0.01);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(cx - radius * 0.38, cy + radius * 0.02);
        ctx.lineTo(cx - radius * 0.08, cy + radius * 0.32);
        ctx.lineTo(cx + radius * 0.42, cy - radius * 0.3);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Görsel kilit çakışması (?bug=lock-overlap)
    if (lockOverlap) {
      if (level === 1) {
        for (const p of state.pieces) {
          const target = cellCenter(p.targetCol, p.targetRow, 1);
          drawLock(target.x * size, target.y * size, CELL1 * size * 0.5, 0.9);
        }
      } else {
        for (const id of ["upper", "lower"]) {
          const gate = gateGeometry(id);
          drawLock(gate.cx * size, gate.cy * size, Math.min(gate.w, gate.h) * size * 0.5, 0.9);
        }
      }
    }

    // Durum bandı (çözüldü / yükleniyor / tamamlandı)
    if (state.transitioning) {
      drawBanner("Yükleniyor...", size);
    } else if (state.screen === "solved") {
      drawBanner("Bulmaca Tamamlandı", size);
    } else if (state.screen === "complete") {
      drawBanner("Tebrikler", size);
    }
  }

  let rafId = 0;
  function loop() {
    draw();
    rafId = window.requestAnimationFrame(loop);
  }

  window.addEventListener("resize", syncCanvas);
  if (typeof window.ResizeObserver === "function") {
    const ro = new ResizeObserver(syncCanvas);
    ro.observe(canvas);
  }

  // ---- Probe (read-only snapshot) ---------------------------------------
  function snapshot() {
    return Object.freeze({
      ready: true,
      screen: state.screen,
      level: state.level,
      solved: state.solved,
      lockOverlap,
      transitionDelayMs,
      touchLog: touchLog.slice(-10),
      touchCancelCount,
      pieces: Object.freeze(
        state.pieces.map((p) =>
          Object.freeze({
            id: p.id,
            color: p.color,
            cell: Object.freeze({ col: p.col, row: p.row }),
            target: Object.freeze({ col: p.targetCol, row: p.targetRow }),
            placed: p.placed,
          }),
        ),
      ),
      visualIssues: lockOverlap
        ? Object.freeze([
            Object.freeze({
              title: "Kilit görseli hedef boşluğunu kaplıyor",
              description:
                "Hedef hücre/boşluk üzerine çizilen kilit ikonu hedef alanı görsel olarak örtüyor; sürükleme mantığı çalışmaya devam ediyor.",
              severity: "P2",
            }),
          ])
        : Object.freeze([]),
      hint: computeHint(),
    });
  }

  Object.defineProperty(window, "__GAME_QA_PROBE__", {
    get: snapshot,
    enumerable: true,
    configurable: true,
  });

  setupLevel1();
  syncCanvas();
  draw();
  rafId = window.requestAnimationFrame(loop);

  window.addEventListener("pagehide", () => {
    if (loadTimer !== null) {
      clearTimeout(loadTimer);
      loadTimer = null;
    }
    if (rafId) cancelAnimationFrame(rafId);
  });
})();
