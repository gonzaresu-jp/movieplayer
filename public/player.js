(() => {
  const root = document.getElementById("playerRoot");
  const src = root?.dataset?.src;
  const video = document.getElementById("video");
  const playerBox = document.getElementById("playerBox");
  const overlay = document.getElementById("overlay");

  if (!root || !src || !video) return;
  video.src = src;

  // ===== Mobile detection =====
  const mqCoarse = window.matchMedia?.("(pointer: coarse)");
  const mqNarrow = window.matchMedia?.("(max-width: 720px)");
  const isMobile = () => !!((mqCoarse && mqCoarse.matches) || (mqNarrow && mqNarrow.matches));

  // ===== Web Audio: 音量200% =====
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioContext();

  // createMediaElementSource は同じ video に対して1回だけ
  const source = audioCtx.createMediaElementSource(video);
  const gainNode = audioCtx.createGain();
  source.connect(gainNode).connect(audioCtx.destination);

  async function ensureAudio() {
    if (audioCtx.state === "suspended") await audioCtx.resume();
  }

  // ===== util =====
  function fmt(t) {
    if (!Number.isFinite(t)) return "--:--";
    t = Math.max(0, t);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = Math.floor(t % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  // ===== Overlay auto-hide (fast + throttled) =====
const UI_HIDE_MS_DESKTOP = 1400;  // ←好みで短く
const UI_HIDE_MS_MOBILE  = 900;   // ←好みで短く
const UI_SHOW_THROTTLE_MS = 60;   // ←イベント連打の抑制

let hideTimer = null;
let lastShowAt = 0;

function hideUi() {
  overlay?.classList.add("hidden");
}

function scheduleHide() {
  if (hideTimer) clearTimeout(hideTimer);
  const ms = isMobile() ? UI_HIDE_MS_MOBILE : UI_HIDE_MS_DESKTOP;
  hideTimer = setTimeout(hideUi, ms);
}

function showUi({ pin = false } = {}) {
  const now = performance.now();
  if (!pin && now - lastShowAt < UI_SHOW_THROTTLE_MS) return; // 連打抑制
  lastShowAt = now;

  overlay?.classList.remove("hidden");
  if (pin) {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    return;
  }
  scheduleHide();
}

function pinUi() {
  showUi({ pin: true });
}

// 初期表示
showUi();


// ===== UI wake events =====
if (playerBox) {
  // クリック/タップ直前は確実に出す
  playerBox.addEventListener("pointerdown", () => showUi(), { passive: true });

  // デスクトップはカーソル移動で追従
  if (!isMobile()) {
    playerBox.addEventListener("pointermove", () => showUi(), { passive: true });
  }

  // 画面外に出たらさっさと消す（任意）
  playerBox.addEventListener("pointerleave", () => hideUi(), { passive: true });
}


  // ===== Autoplay / Audio unlock =====
  let didFirstUserGesture = false;

  async function tryAutoPlay() {
    try {
      // autoplay成功率を上げるため、最初は必ずミュート
      video.playsInline = true;
      video.muted = true;

      // metadata待ち（Safari事故減）
      if (video.readyState < 1) {
        await new Promise((r) => video.addEventListener("loadedmetadata", r, { once: true }));
      }

      const p = video.play();
      if (p && typeof p.catch === "function") await p.catch(() => {});
    } catch {
      // 無視（ユーザー操作を待つ）
    } finally {
      showUi();
    }
  }

  // 最初のユーザー操作で音を復帰（AudioContext resume → unmute）
  async function unlockAudioByGesture() {
    if (didFirstUserGesture) return;
    didFirstUserGesture = true;

    try {
      await ensureAudio();
      video.muted = false;
      // ここで「ミュート解除した瞬間に止まってる」ケース対策
      if (video.paused) {
        const p = video.play();
        if (p && typeof p.catch === "function") await p.catch(() => {});
      }
    } catch {
      didFirstUserGesture = false;
    }
  }

  // ページ表示直後に自動再生を試す（タイミングずらし）
  requestAnimationFrame(() => queueMicrotask(() => tryAutoPlay()));

  // unlock を確実に呼ぶ（※あなたの元コードだとここが無くて「ずっとミュート」の事故が起きる）
  ["pointerdown", "touchstart", "mousedown", "keydown"].forEach((ev) => {
    window.addEventListener(
      ev,
      () => {
        // passiveイベントでもunlockは可能
        unlockAudioByGesture();
      },
      { once: true, passive: true }
    );
  });

  // ===== Seek bar =====
  const seek = document.getElementById("seek");
  const curTime = document.getElementById("curTime");
  const durTime = document.getElementById("durTime");

  let isSeeking = false;

  function updateSeekFromVideo() {
  if (!seek || isSeeking) return;
  const d = video.duration;
  if (!Number.isFinite(d) || d <= 0) return;
  const v = video.currentTime / d;
  seek.value = String(Math.floor(v * 1000));
  setFill(seek, v); // ★追加
}


  function updateTimeLabels() {
    if (curTime) curTime.textContent = fmt(video.currentTime);
    if (durTime) durTime.textContent = fmt(video.duration);
  }
  
  function setFill(el, value01) {
  if (!el) return;
  const v = Math.max(0, Math.min(1, value01));
  el.style.setProperty("--fill", `${(v * 100).toFixed(3)}%`);
}


  seek?.addEventListener("input", () => {
  pinUi();
  isSeeking = true;
  const d = video.duration;
  if (!Number.isFinite(d) || d <= 0) return;
  const v = Number(seek.value) / 1000;
  const t = v * d;
  if (curTime) curTime.textContent = fmt(t);
  setFill(seek, v); // ★追加
});


  video.addEventListener("timeupdate", () => {
    updateTimeLabels();
    updateSeekFromVideo();
  });

  seek?.addEventListener("input", () => {
  pinUi();
  isSeeking = true;
  const d = video.duration;
  if (!Number.isFinite(d) || d <= 0) return;
  const v = Number(seek.value) / 1000;
  const t = v * d;
  if (curTime) curTime.textContent = fmt(t);
  setFill(seek, v); // ★追加
});


  seek?.addEventListener("change", async () => {
    await ensureAudio();
    const d = video.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    const t = (Number(seek.value) / 1000) * d;
    video.currentTime = t;
    isSeeking = false;
    showUi();
  });

  // ===== Hover Preview (seek bar thumbnail) =====
  const preview = document.getElementById("preview");
  const previewCanvas = document.getElementById("previewCanvas");
  const previewTimeEl = document.getElementById("previewTime");
  const pctx = previewCanvas ? previewCanvas.getContext("2d") : null;

  const previewVideo = document.createElement("video");
  previewVideo.muted = true;
  previewVideo.playsInline = true;
  previewVideo.preload = "metadata";
  previewVideo.src = video.src;
  previewVideo.setAttribute("muted", "");
  previewVideo.setAttribute("playsinline", "");

  let lastPreviewReq = 0;
  let pendingTarget = null;
  let previewReady = false;
  let previewBusy = false;

  previewVideo.addEventListener("loadedmetadata", () => {
    previewReady = true;
  });

  function showPreview() {
    preview?.classList.remove("hidden");
  }
  function hidePreview() {
    preview?.classList.add("hidden");
    pendingTarget = null;
  }

  function syncCanvasToCssSize() {
    if (!previewCanvas) return false;
    const rect = previewCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (previewCanvas.width !== w) previewCanvas.width = w;
    if (previewCanvas.height !== h) previewCanvas.height = h;
    return true;
  }

  function drawPreviewFrame() {
    if (!pctx || !previewCanvas) return;
    if (!syncCanvasToCssSize()) return;
    try {
      pctx.drawImage(previewVideo, 0, 0, previewCanvas.width, previewCanvas.height);
    } catch {}
  }

  previewVideo.addEventListener("seeked", () => {
    previewBusy = false;
    drawPreviewFrame();
    if (pendingTarget != null) {
      const t = pendingTarget;
      pendingTarget = null;
      requestPreviewAt(t);
    }
  });

  previewVideo.addEventListener("error", () => {
    previewBusy = false;
  });

  function requestPreviewAt(targetTimeSec) {
    if (!previewReady) return;

    const now = Date.now();
    if (now - lastPreviewReq < 120) {
      pendingTarget = targetTimeSec;
      return;
    }
    lastPreviewReq = now;

    const d = previewVideo.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    const t = Math.max(0, Math.min(d, targetTimeSec));

    if (previewBusy || previewVideo.seeking) {
      pendingTarget = t;
      return;
    }

    previewBusy = true;
    try {
      previewVideo.currentTime = t;
    } catch {
      previewBusy = false;
    }
  }

  if (seek && !isMobile()) {
    seek.addEventListener("mousemove", (e) => {
      const d = video.duration;
      if (!Number.isFinite(d) || d <= 0) return;

      const rect = seek.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const pct = rect.width > 0 ? x / rect.width : 0;
      const t = pct * d;

      showPreview();
      if (previewTimeEl) previewTimeEl.textContent = fmt(t);
      if (preview) preview.style.left = `${pct * 100}%`;

      requestPreviewAt(t);
    });

    seek.addEventListener("mouseleave", hidePreview);
  } else {
    hidePreview();
  }

  // ===== Icons (play/loop/fs) =====
  const btnPlay = document.getElementById("btnPlay");
  const btnLoop = document.getElementById("btnLoop");
  const btnFs = document.getElementById("btnFs");

  const ICON_PLAY = "▶";
  const ICON_PAUSE = "⏸";
  const ICON_LOOP_OFF = "→";
  const ICON_LOOP_ON = "↻";
  const ICON_FS_ENTER = "⛶";
  const ICON_FS_EXIT = "⤫";

  function isFullscreenNow() {
    return !!document.fullscreenElement;
  }

  function syncPlayIcon() {
    if (!btnPlay) return;
    const paused = video.paused;
    btnPlay.textContent = paused ? ICON_PLAY : ICON_PAUSE;
    btnPlay.title = paused ? "再生" : "一時停止";
    btnPlay.classList.toggle("on", !paused);
  }

  function syncLoopIcon() {
    if (!btnLoop) return;
    btnLoop.textContent = video.loop ? ICON_LOOP_ON : ICON_LOOP_OFF;
    btnLoop.title = video.loop ? "ループON" : "ループOFF";
    btnLoop.classList.toggle("on", video.loop);
  }

  function syncFsIcon() {
    if (!btnFs) return;
    const on = isFullscreenNow();
    btnFs.textContent = on ? ICON_FS_EXIT : ICON_FS_ENTER;
    btnFs.title = on ? "フルスクリーン解除" : "フルスクリーン";
    btnFs.classList.toggle("on", on);
  }

  syncPlayIcon();
  syncLoopIcon();
  syncFsIcon();

  // ===== Play/Pause =====
  async function togglePlay() {
    await ensureAudio();
    // ここで gesture 後に確実にunmuteされてるべきだが、念のため
    if (video.muted) video.muted = false;

    if (video.paused) await video.play();
    else video.pause();
    syncPlayIcon();
  }

  btnPlay?.addEventListener("click", async () => {
    await unlockAudioByGesture();
    await togglePlay();
    showUi();
  });

  video.addEventListener("play", syncPlayIcon);
  video.addEventListener("pause", syncPlayIcon);
  video.addEventListener("ended", syncPlayIcon);

  // ===== Single click / Double click (toggle play / fullscreen) =====
  let clickTimer = null;

playerBox?.addEventListener("click", async (e) => {
  const tag = e.target?.tagName;
  if (tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || e.target?.closest(".controls")) return;

  // ★ モバイル: 1タップ目は「UI表示のみ」。再生/停止は2タップ目から。
  if (isMobile() && overlay?.classList.contains("hidden")) {
    showUi();
    return;
  }

  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = setTimeout(async () => {
    clickTimer = null;
    await unlockAudioByGesture();
    await togglePlay();
    showUi();
  }, isMobile() ? 120 : 160); // ←体感速度UP
});

  async function toggleFs() {
    showUi();
    const el = playerBox || document.documentElement;
    if (!isFullscreenNow()) {
      await el.requestFullscreen?.();
    } else {
      await document.exitFullscreen?.();
    }
  }

  if (!isMobile()) {
    playerBox?.addEventListener("dblclick", async (e) => {
      const tag = e.target?.tagName;
      if (tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || e.target?.closest(".controls")) return;

      e.preventDefault();
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
      }
      await toggleFs();
    });
  }

  // ===== Loop (full) =====
  btnLoop?.addEventListener("click", () => {
    video.loop = !video.loop;
    syncLoopIcon();
    showUi();
  });

  // ===== AB Loop =====
  let loopA = null;
  let loopB = null;
  let abOn = false;

  const chipA = document.getElementById("chipA");
  const chipB = document.getElementById("chipB");
  const btnAB = document.getElementById("btnAB");

  // ===== AB Bar (seek overlay + draggable) =====
  let abUi = {
    wrap: null,
    range: null,
    hA: null,
    hB: null,
    labelA: null,
    labelB: null,
    dragging: null, // "A" | "B" | "RANGE" | null
    dragStartX: 0,
    dragStartA: 0,
    dragStartB: 0,
  };

  function injectABCss() {
    const css = `
/* AB overlay on seek */
.seek { position: relative; }
.abwrap{
  position:absolute;
  left:0px; right:8px;
  top: 22px;
  height: 26px;
  pointer-events:none;
  z-index: 5;
  width: 90%;
  margin: 0 auto;
}
.abrange{
  position:absolute;
  top: -18px;
  height: 24px;
  border-radius: 9px;
  background: rgba(109,124,255,.28);
  border: 1px solid rgba(109,124,255,.45);
  pointer-events: auto;
}
.abhandle{
  position:absolute;
  top: -46px;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: rgba(18,22,34,.85);
  border: 1px solid rgba(255,255,255,.22);
  box-shadow: 0 2px 10px rgba(0,0,0,.35);
  transform: translateX(-50%);
  pointer-events: auto;
  touch-action: none;
}
.abhandle::after{
  content:"";
  position:absolute;
  left:50%; top:50%;
  width:4px; height:12px;
  transform:translate(-50%,-50%);
  border-radius:4px;
  background: rgba(255,255,255,.65);
}
.abtag{
  position:absolute;
  top:-4px;
  transform: translateX(-50%);
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(0,0,0,.55);
  border: 1px solid rgba(255,255,255,.16);
  color: rgba(255,255,255,.9);
  pointer-events:none;
  white-space:nowrap;
}
.abwrap.off { display:none; }

@media (max-width: 720px), (pointer: coarse){
  .abhandle{ width:28px; height:28px; top:0px; }
  .abwrap{ height:30px; }
  .abrange{ top: 8px; height: 14px; }
}
`;
    const st = document.createElement("style");
    st.textContent = css;
    document.head.appendChild(st);
  }

  function ensureABBarDom() {
    if (!seek) return false;
    if (abUi.wrap) return true;

    injectABCss();

    const seekParent = seek.closest(".seek") || seek.parentElement;
    if (!seekParent) return false;

    const wrap = document.createElement("div");
    wrap.className = "abwrap off";

    const range = document.createElement("div");
    range.className = "abrange";

    const hA = document.createElement("div");
    hA.className = "abhandle";
    hA.dataset.which = "A";

    const hB = document.createElement("div");
    hB.className = "abhandle";
    hB.dataset.which = "B";

    const labelA = document.createElement("div");
    labelA.className = "abtag";
    labelA.textContent = "A";

    const labelB = document.createElement("div");
    labelB.className = "abtag";
    labelB.textContent = "B";

    wrap.appendChild(range);
    wrap.appendChild(hA);
    wrap.appendChild(hB);
    wrap.appendChild(labelA);
    wrap.appendChild(labelB);

    seekParent.appendChild(wrap);

    abUi = { ...abUi, wrap, range, hA, hB, labelA, labelB };

    function pctFromClientX(clientX) {
      const r = seek.getBoundingClientRect();
      const x = Math.max(0, Math.min(r.width, clientX - r.left));
      return r.width > 0 ? x / r.width : 0;
    }
    function timeFromClientX(clientX) {
      const d = video.duration;
      if (!Number.isFinite(d) || d <= 0) return 0;
      return pctFromClientX(clientX) * d;
    }

    function clampAB() {
      const d = video.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      if (loopA != null) loopA = Math.max(0, Math.min(d, loopA));
      if (loopB != null) loopB = Math.max(0, Math.min(d, loopB));
      if (loopA != null && loopB != null && loopA > loopB) {
        const t = loopA;
        loopA = loopB;
        loopB = t;
      }
    }

    function startDrag(which, e) {
      e.preventDefault();
      e.stopPropagation();
      pinUi();
      abUi.dragging = which;
      abUi.dragStartX = e.clientX;
      abUi.dragStartA = loopA ?? 0;
      abUi.dragStartB = loopB ?? 0;

      if (which === "RANGE" && (loopA == null || loopB == null)) {
        abUi.dragging = null;
        return;
      }

      try {
        e.target.setPointerCapture(e.pointerId);
      } catch {}
    }

    function onMove(e) {
      if (!abUi.dragging) return;
      const d = video.duration;
      if (!Number.isFinite(d) || d <= 0) return;

      if (abUi.dragging === "A") {
        loopA = timeFromClientX(e.clientX);
        abOn = false;
        clampAB();
        refreshABUi();
        pinUi();
        return;
      }
      if (abUi.dragging === "B") {
        loopB = timeFromClientX(e.clientX);
        abOn = false;
        clampAB();
        refreshABUi();
        pinUi();
        return;
      }
      if (abUi.dragging === "RANGE") {
        const dx = e.clientX - abUi.dragStartX;
        const r = seek.getBoundingClientRect();
        const dt = r.width > 0 ? (dx / r.width) * d : 0;

        const width = abUi.dragStartB - abUi.dragStartA;
        let a = abUi.dragStartA + dt;
        let b = abUi.dragStartB + dt;

        if (a < 0) {
          a = 0;
          b = width;
        }
        if (b > d) {
          b = d;
          a = d - width;
        }

        loopA = a;
        loopB = b;
        abOn = false;
        clampAB();
        refreshABUi();
        pinUi();
        return;
      }
    }

    function endDrag(e) {
      if (!abUi.dragging) return;
      abUi.dragging = null;
      showUi();
      try {
        e.target.releasePointerCapture(e.pointerId);
      } catch {}
    }

    hA.addEventListener("pointerdown", (e) => startDrag("A", e));
    hB.addEventListener("pointerdown", (e) => startDrag("B", e));
    range.addEventListener("pointerdown", (e) => startDrag("RANGE", e));

    [hA, hB, range].forEach((el) => {
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", endDrag);
      el.addEventListener("pointercancel", endDrag);
    });

    window.addEventListener("resize", () => syncABBar(), { passive: true });

    return true;
  }

  function syncABBar() {
    if (!seek) return;
    if (!ensureABBarDom()) return;

    const d = video.duration;
    const ok = loopA != null && loopB != null && Number.isFinite(d) && d > 0 && loopA < loopB;

    if (!ok) {
      abUi.wrap.classList.add("off");
      return;
    }
    abUi.wrap.classList.remove("off");

    const aPct = loopA / d;
    const bPct = loopB / d;

    const left = Math.max(0, Math.min(1, aPct)) * 100;
    const right = Math.max(0, Math.min(1, bPct)) * 100;

    abUi.range.style.left = `${left}%`;
    abUi.range.style.width = `${Math.max(0.5, right - left)}%`;

    abUi.hA.style.left = `${left}%`;
    abUi.hB.style.left = `${right}%`;

    abUi.labelA.style.left = `${left}%`;
    abUi.labelB.style.left = `${right}%`;

    abUi.labelA.textContent = `A ${fmt(loopA)}`;
    abUi.labelB.textContent = `B ${fmt(loopB)}`;
  }

  function refreshABUi() {
    if (chipA) chipA.textContent = "S: " + (loopA == null ? "--" : fmt(loopA));
    if (chipB) chipB.textContent = "E: " + (loopB == null ? "--" : fmt(loopB));
    const ok = loopA != null && loopB != null && loopA < loopB;
    if (btnAB) btnAB.disabled = !ok;
    if (btnAB) btnAB.classList.toggle("on", abOn && ok);
    syncABBar();
  }

  document.getElementById("btnMarkA")?.addEventListener("click", () => {
    loopA = video.currentTime;
    abOn = false;
    refreshABUi();
    showUi();
  });

  document.getElementById("btnMarkB")?.addEventListener("click", () => {
    loopB = video.currentTime;
    abOn = false;
    refreshABUi();
    showUi();
  });

  btnAB?.addEventListener("click", () => {
    const ok = loopA != null && loopB != null && loopA < loopB;
    if (!ok) return;
    abOn = !abOn;
    refreshABUi();
    showUi();
  });

  video.addEventListener("timeupdate", () => {
    if (!abOn) return;
    if (loopA == null || loopB == null) return;
    if (video.currentTime >= loopB) video.currentTime = loopA;
  });

  refreshABUi();

  // ===== Volume boost + DEBUG =====
  const vol = document.getElementById("vol");
  const volVal = document.getElementById("volVal");

  function setVolPct(pct) {
  pct = Math.max(0, Math.min(200, pct));
  if (vol) vol.value = String(pct);
  if (volVal) volVal.textContent = pct + "%";
  gainNode.gain.value = pct / 100;

  setFill(vol, pct / 200); // ★追加（0..1）
}

  vol?.addEventListener("input", async () => {
    await unlockAudioByGesture();
    await ensureAudio();
    setVolPct(Number(vol.value));
    pinUi();
  });

  setVolPct(100);

  // ===== Speed =====
  const speed = document.getElementById("speed");
  speed?.addEventListener("change", () => {
    video.playbackRate = Number(speed.value);
    showUi();
  });

  // ===== Screenshot =====
  document.getElementById("btnShot")?.addEventListener("click", async () => {
    await unlockAudioByGesture();
    await ensureAudio();
    if (video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);

    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      const ts = Math.floor(video.currentTime * 1000);
      a.href = URL.createObjectURL(blob);
      a.download = `shot_${ts}.png`;
      a.click();
      URL.revokeObjectURL(a.href);
    }, "image/png");

    showUi();
  });

  // ===== Fullscreen button =====
  btnFs?.addEventListener("click", async () => {
    await unlockAudioByGesture();
    await toggleFs();
  });

  document.addEventListener("fullscreenchange", syncFsIcon);
  syncFsIcon();

  // ===== Mobile UI: compact mode (CSS inject + extra buttons + advanced drawer) =====
  function injectMobileCss() {
    const css = `
/* ===== Mobile compact UI (injected) ===== */
@media (max-width: 720px), (pointer: coarse) {
  .controls { padding: 10px 10px 12px !important; }
  .row2 { gap: 8px !important; flex-wrap: wrap !important; }
  .row2 .left, .row2 .right { gap: 6px !important; flex-wrap: wrap !important; }
  .btn { padding: 10px 12px !important; font-size: 14px !important; }

  .m-hide { display: none !important; }

  .mbar {
    position: absolute;
    left: 0; right: 0; bottom: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 10px calc(10px + env(safe-area-inset-bottom));
    background: linear-gradient(to top, rgba(0,0,0,.75), rgba(0,0,0,0));
    pointer-events: auto;
  }
  .mbar .mgroup { display:flex; gap:10px; align-items:center; }
  .mbar .mbtn {
    border: 1px solid rgba(255,255,255,.22);
    background: rgba(18,22,34,.75);
    color: #fff;
    border-radius: 999px;
    padding: 12px 14px;
    min-width: 44px;
    font-weight: 700;
    touch-action: manipulation;
  }
  .mbar .mtime {
    font-size: 12px;
    color: rgba(255,255,255,.85);
    padding: 6px 10px;
    border-radius: 999px;
    border: 1px solid rgba(255,255,255,.14);
    background: rgba(18,22,34,.55);
    white-space: nowrap;
  }

  .mdrawer {
    position: absolute;
    left: 10px; right: 10px;
    bottom: calc(64px + env(safe-area-inset-bottom));
    border: 1px solid rgba(255,255,255,.18);
    background: rgba(10,12,18,.92);
    border-radius: 14px;
    padding: 10px;
    display: none;
    pointer-events: auto;
  }
  .mdrawer.on { display: block; }
  .mdrawer .mrow { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
  .mdrawer .mrow .chip { margin:0 !important; }

  #preview { display:none !important; }
}
`;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
  }

  function setupMobileUi() {
    if (!isMobile()) return;

    injectMobileCss();

    const hideIds = [
      "btnMarkA",
      "btnMarkB",
      "btnAB",
      "chipA",
      "chipB",
      "btnShot",
      "vol",
      "volVal",
      "speed",
      "btnLoop",
    ];
    for (const id of hideIds) {
      const el = document.getElementById(id);
      if (el) el.classList.add("m-hide");
      if (el && el.closest("label")) el.closest("label").classList.add("m-hide");
    }

    const mbar = document.createElement("div");
    mbar.className = "mbar";
    mbar.innerHTML = `
      <div class="mgroup">
        <button class="mbtn" id="mBack10" type="button">-10</button>
        <button class="mbtn" id="mFwd10" type="button">+10</button>
      </div>
      <div class="mgroup">
        <span class="mtime" id="mTime">--:-- / --:--</span>
        <button class="mbtn" id="mMore" type="button">⋯</button>
      </div>
    `;

    const drawer = document.createElement("div");
    drawer.className = "mdrawer";
    drawer.innerHTML = `
      <div class="mrow" style="margin-bottom:8px;">
        <button class="mbtn" id="mLoop" type="button">↻</button>
        <button class="mbtn" id="mShot" type="button">Shot</button>
        <button class="mbtn" id="mFs" type="button">⛶</button>
      </div>
      <div class="mrow">
        <button class="mbtn" id="mA" type="button">S</button>
        <button class="mbtn" id="mB" type="button">E</button>
        <button class="mbtn" id="mAB" type="button">S↔E</button>
      </div>
      <div class="mrow" style="margin-top:10px;">
        <label class="chip" style="display:flex;align-items:center;gap:8px;">
          <input id="mVol" type="range" min="0" max="200" value="100">
          音量:
          <span id="mVolVal">100%</span>
        </label>
        <label class="chip" style="display:flex;align-items:center;gap:8px;">速度:
          <select id="mSpeed" class="select">
            <option value="0.5">0.5x</option>
            <option value="0.75">0.75x</option>
            <option value="1" selected>1.0x</option>
            <option value="1.25">1.25x</option>
            <option value="1.5">1.5x</option>
            <option value="2">2.0x</option>
          </select>
        </label>
      </div>
    `;

    overlay?.querySelector(".controls")?.appendChild(drawer);
    overlay?.querySelector(".controls")?.appendChild(mbar);

    const mTime = document.getElementById("mTime");
    function syncMobileTime() {
      if (!mTime) return;
      mTime.textContent = `${fmt(video.currentTime)} / ${fmt(video.duration)}`;
    }
    video.addEventListener("timeupdate", syncMobileTime);
    video.addEventListener("loadedmetadata", syncMobileTime);
    syncMobileTime();

    document.getElementById("mBack10")?.addEventListener("click", async () => {
      await unlockAudioByGesture();
      await ensureAudio();
      video.currentTime = Math.max(0, video.currentTime - 10);
      showUi();
    });
    document.getElementById("mFwd10")?.addEventListener("click", async () => {
      await unlockAudioByGesture();
      await ensureAudio();
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
      showUi();
    });

    const mMore = document.getElementById("mMore");
    mMore?.addEventListener("click", async () => {
      await unlockAudioByGesture();
      await ensureAudio();
      drawer.classList.toggle("on");
      pinUi();
    });

    document.getElementById("mLoop")?.addEventListener("click", () => {
      video.loop = !video.loop;
      syncLoopIcon();
      pinUi();
    });
    document.getElementById("mShot")?.addEventListener("click", () => {
      document.getElementById("btnShot")?.click();
      pinUi();
    });
    document.getElementById("mFs")?.addEventListener("click", async () => {
      await unlockAudioByGesture();
      await toggleFs();
      pinUi();
    });

    document.getElementById("mA")?.addEventListener("click", () => {
      loopA = video.currentTime;
      abOn = false;
      refreshABUi();
      pinUi();
    });
    document.getElementById("mB")?.addEventListener("click", () => {
      loopB = video.currentTime;
      abOn = false;
      refreshABUi();
      pinUi();
    });
    document.getElementById("mAB")?.addEventListener("click", () => {
      const ok = loopA != null && loopB != null && loopA < loopB;
      if (!ok) return;
      abOn = !abOn;
      refreshABUi();
      pinUi();
    });

    const mVol = document.getElementById("mVol");
    const mVolVal = document.getElementById("mVolVal");
    const mSpeed = document.getElementById("mSpeed");

    function setMobileVol(pct) {
  pct = Math.max(0, Math.min(200, pct));
  if (mVol) mVol.value = String(pct);
  if (mVolVal) mVolVal.textContent = pct + "%";
  setVolPct(pct);

  setFill(mVol, pct / 200); // ★追加
}

    mVol?.addEventListener("input", async () => {
      await unlockAudioByGesture();
      await ensureAudio();
      setMobileVol(Number(mVol.value));
      pinUi();
    });

    if (mSpeed && speed) mSpeed.value = String(speed.value);
    mSpeed?.addEventListener("change", () => {
      const v = Number(mSpeed.value);
      video.playbackRate = v;
      if (speed) speed.value = String(v);
      pinUi();
    });

    if (mVol) mVol.value = vol?.value ?? "100";
    if (mVolVal) mVolVal.textContent = (vol?.value ?? "100") + "%";

    const obs = new MutationObserver(() => {
      if (overlay?.classList.contains("hidden")) drawer.classList.remove("on");
    });
    if (overlay) obs.observe(overlay, { attributes: true, attributeFilter: ["class"] });
  }

  setupMobileUi();

  // ===== Keyboard =====
  document.addEventListener("keydown", async (e) => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.isContentEditable))
      return;

    if (e.key === " ") {
      e.preventDefault();
      await unlockAudioByGesture();
      await togglePlay();
      showUi();
      return;
    }
    if (e.key === "ArrowLeft") {
      await unlockAudioByGesture();
      video.currentTime = Math.max(0, video.currentTime - 5);
      showUi();
      return;
    }
    if (e.key === "ArrowRight") {
      await unlockAudioByGesture();
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 5);
      showUi();
      return;
    }

    if (e.key === "a" || e.key === "A") {
      loopA = video.currentTime;
      abOn = false;
      refreshABUi();
      showUi();
      return;
    }
    if (e.key === "b" || e.key === "B") {
      loopB = video.currentTime;
      abOn = false;
      refreshABUi();
      showUi();
      return;
    }
    if (e.key === "l" || e.key === "L") {
      if (btnAB && !btnAB.disabled) {
        abOn = !abOn;
        refreshABUi();
      }
      showUi();
      return;
    }
    if (e.key === "s" || e.key === "S") {
      document.getElementById("btnShot")?.click();
      return;
    }
    if (e.key === "f" || e.key === "F") {
      await unlockAudioByGesture();
      await toggleFs();
      return;
    }
  });

  // ===== Download: if AB set, download clip =====
  const dl = document.querySelector("a.dl");
  dl?.addEventListener("click", (e) => {
    const ok = loopA != null && loopB != null && loopA < loopB;
    if (!ok) return;

    e.preventDefault();

    const url = new URL(dl.href, location.origin);
    url.searchParams.set("a", String(loopA));
    url.searchParams.set("b", String(loopB));
    url.searchParams.set("mode", "copy"); // or "enc"

    location.href = url.toString();
  });
})();

