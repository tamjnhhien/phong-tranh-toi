// Ứng dụng Phòng Tranh Tối: đọc manifest IIIF, nối lõi thuần JS, điều khiển đèn pin & lời kể.
import {
  pyramid,
  tileAt,
  fitScale,
  clampView,
  zoomAt,
  follow,
  createWatcher,
} from "./core-client.js";
import { TileManager } from "./tile-manager.js";
import { WebGLStage, FallbackStage } from "./renderer.js";

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const DEFAULT_RAKING_ANGLE = Math.atan2(-0.42, -0.9);
const TOUCH_LAMP_OFFSET = 84;
const MAX_SCALE = 3;

async function boot() {
  const res = await fetch("./manifest.json");
  if (!res.ok) throw new Error(`Không đọc được manifest.json (${res.status})`);
  const manifest = await res.json();

  const canvasItem = manifest.items[0];
  const artwork = manifest.artwork;
  const imageSize = { w: canvasItem.width, h: canvasItem.height };
  const tileSize = artwork.tileSize || 512;
  const pxPerCm = imageSize.w / artwork.widthCm;
  const spots = (canvasItem.annotations?.[0]?.items || []).map((ann) => ann.spot);

  const stageEl = document.getElementById("tuong");
  const trailHost = document.getElementById("vet");
  const markersEl = document.getElementById("dau-diem");
  const countEl = document.getElementById("so-thay");
  const storyEl = document.getElementById("loi-ke");
  const creditEl = document.getElementById("nhan-tranh");
  const rakingNoteEl = document.getElementById("ghi-chu-xien");
  const scaleBarEl = document.getElementById("thanh-thuoc");
  const scaleLabelEl = document.getElementById("chu-thuoc");
  const btnPrev = document.getElementById("nut-lui");
  const btnNext = document.getElementById("nut-toi");
  const btnZoomOut = document.getElementById("nut-ra");
  const btnZoomIn = document.getElementById("nut-vao");
  const btnRaking = document.getElementById("nut-xien");
  const btnRoom = document.getElementById("nut-phong");

  // Điền nhãn bảo tàng từ dữ liệu manifest để luôn đủ tác giả, tên, năm, chất liệu, nơi giữ, số hiệu, giấy phép.
  creditEl.innerHTML = "";
  const creditLead = document.createTextNode(`${artwork.artist}, `);
  const titleItalic = document.createElement("i");
  titleItalic.textContent = artwork.title;
  const creditMid = document.createTextNode(
    `, ${artwork.year}. ${artwork.medium}, ${artwork.heightCm} × ${artwork.widthCm} cm. `,
  );
  const holderLink = document.createElement("a");
  holderLink.href = artwork.sourceUrl;
  holderLink.target = "_blank";
  holderLink.rel = "noopener";
  holderLink.textContent = artwork.holder.replace("The Metropolitan Museum of Art", "The Met");
  const creditTail = document.createTextNode(`, số ${artwork.accession}. Ảnh CC0.`);
  creditEl.append(creditLead, titleItalic, creditMid, holderLink, creditTail);

  // Vệt nhớ cho cả sơ đồ mini lẫn texture WebGL.
  const trailCanvas = document.createElement("canvas");
  trailCanvas.width = 256;
  trailCanvas.height = 188;
  trailCanvas.className = "vet-canvas";
  trailCanvas.setAttribute("aria-hidden", "true");
  trailHost.append(trailCanvas);
  const trailCtx = trailCanvas.getContext("2d");
  trailCtx.fillStyle = "#000";
  trailCtx.fillRect(0, 0, 256, 188);

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reducedMotion = reducedMotionQuery.matches;
  reducedMotionQuery.addEventListener?.("change", (e) => {
    reducedMotion = e.matches;
  });

  const isTouchDevice =
    window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;

  const watcher = createWatcher(spots);
  const state = {
    story: "Di đèn trên tranh. Chỗ nào có chuyện, lời kể sẽ hiện ở đây.",
    found: [],
    raking: false,
    rakingAngle: DEFAULT_RAKING_ANGLE,
    roomLight: false,
    roomMix: 0,
    scaleShown: 0.25,
    tourIndex: -1,
    finaleTriggered: false,
  };

  let view = null;
  let minScale = 0.2;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let lamp = [0, 0];
  let targetLamp = [0, 0];
  let following = false;
  let journey = null;
  let introBrightness = reducedMotion ? 1 : 0;
  let dirty = true;
  let lastTime = performance.now();
  let keyFollowTimer = null;

  const marginFor = (w) => (w < 620 ? 18 : 40);
  const toScreen = (ix, iy) => [
    (ix - view.x) * view.scale + view.w * 0.5,
    (iy - view.y) * view.scale + view.h * 0.5,
  ];
  const toImage = (sx, sy) => [
    view.x + (sx - view.w * 0.5) / view.scale,
    view.y + (sy - view.h * 0.5) / view.scale,
  ];

  const markDirty = () => {
    dirty = true;
  };

  const tileManager = new TileManager({
    serviceBase: `./${artwork.imageService}`,
    size: imageSize,
    tileSize,
    isTouch: isTouchDevice,
    onBaseReady: () => markDirty(),
    onTileReady: () => markDirty(),
  });

  let stage;
  const levels = pyramid(imageSize, tileSize);
  const baseTile = tileAt(imageSize, tileSize, levels, levels.length - 1, 0, 0);
  const baseTileUrl = `./${artwork.imageService}/${baseTile.url}`;

  if (WebGLStage.isSupported()) {
    try {
      stage = new WebGLStage({
        container: stageEl,
        trailCanvas,
        imageSize,
        tileManager,
        onContextChange: (restored) => {
          if (restored && view) {
            const [ix, iy] = toImage(lamp[0], lamp[1]);
            tileManager.sync(view, dpr, { x: ix, y: iy }, performance.now());
            markDirty();
          }
        },
      });
    } catch {
      stage = new FallbackStage({
        container: stageEl,
        imageSize,
        baseTileUrl,
        title: artwork.title,
        onBaseReady: () => markDirty(),
      });
    }
  } else {
    stage = new FallbackStage({
      container: stageEl,
      imageSize,
      baseTileUrl,
      title: artwork.title,
      onBaseReady: () => markDirty(),
    });
  }

  function updateUI() {
    if (storyEl.textContent !== state.story) {
      storyEl.textContent = state.story;
    }

    const total = spots.length;
    const countText = state.finaleTriggered
      ? `Đã thấy đủ ${state.found.length} trong ${total} chỗ`
      : `Đã thấy ${state.found.length} trong ${total} chỗ`;
    if (countEl.textContent !== countText) {
      countEl.textContent = countText;
    }

    btnRaking.setAttribute("aria-pressed", String(state.raking));
    btnRoom.setAttribute("aria-pressed", String(state.roomLight));
    rakingNoteEl.hidden = !state.raking;

    const scale = view ? view.scale : state.scaleShown;
    const cmStep =
      [0.5, 1, 2, 5, 10, 20].findLast((c) => c * pxPerCm * scale <= 150) || 0.5;
    scaleBarEl.style.width = `${(cmStep * pxPerCm * scale).toFixed(1)}px`;
    scaleLabelEl.textContent = `${String(cmStep).replace(".", ",")} cm trên tranh thật`;
  }

  function renderFoundMarkers() {
    markersEl.innerHTML = "";
    for (const id of state.found) {
      const idx = spots.findIndex((s) => s.id === id);
      const spot = spots[idx];
      if (!spot) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", `Rọi lại: ${spot.name}`);
      btn.style.left = `${(spot.x / imageSize.w) * 100}%`;
      btn.style.top = `${(spot.y / imageSize.h) * 100}%`;
      btn.addEventListener("click", () => goToSpot(idx));
      markersEl.append(btn);
    }
  }

  function resize() {
    const w = stageEl.clientWidth;
    const h = stageEl.clientHeight;
    if (!w || !h) return;

    const prev = view;
    const margin = marginFor(w);
    minScale = fitScale(imageSize, { w, h }, margin);
    view = {
      x: prev ? prev.x : imageSize.w / 2,
      y: prev ? prev.y : imageSize.h / 2,
      scale: prev ? clamp(prev.scale, minScale, MAX_SCALE) : minScale,
      w,
      h,
    };

    if (!prev) {
      const portrait = w < h * 1.1;
      view.scale = portrait ? (h * 0.86) / imageSize.h : minScale;
      if (portrait) view.x = 1900;
      view = clampView(view, imageSize, margin);
      targetLamp = toScreen(1900, 1500);
      lamp = [...targetLamp];
    } else {
      view = clampView(view, imageSize, margin);
    }

    dpr = Math.min(window.devicePixelRatio || 1, 2);
    stage.resize(w, h, dpr);
    updateUI();
    markDirty();
  }

  function zoomBy(factor, sx = lamp[0], sy = lamp[1]) {
    if (!view) return;
    journey = null;
    view = zoomAt(view, imageSize, factor, sx, sy, minScale, MAX_SCALE, marginFor(view.w));
    markDirty();
  }

  function goToSpot(index) {
    const spot = spots[index];
    if (!spot || !view) return;
    state.tourIndex = index;
    const margin = marginFor(view.w);
    const targetScale = clamp(
      Math.max(spot.near * 1.12, minScale * 1.25),
      minScale,
      MAX_SCALE,
    );
    const destView = clampView(
      { ...view, scale: targetScale, x: spot.x, y: spot.y },
      imageSize,
      margin,
    );
    following = false;

    if (reducedMotion) {
      // Máy bật giảm chuyển động thì nhảy thẳng tới chi tiết, không bay.
      journey = null;
      view = destView;
      lamp = toScreen(spot.x, spot.y);
      targetLamp = [...lamp];
      markDirty();
      return;
    }

    const [ax, ay] = toImage(lamp[0], lamp[1]);
    journey = {
      t: 0,
      from: { ...view },
      to: destView,
      lampFrom: [ax, ay],
      lampTo: [spot.x, spot.y],
      duration: 1.9,
    };
    markDirty();
  }

  function pointerToLamp(e) {
    const rect = stageEl.getBoundingClientRect();
    const yOffset = e.pointerType === "touch" ? TOUCH_LAMP_OFFSET : 0;
    return [e.clientX - rect.left, e.clientY - rect.top - yOffset];
  }

  // Theo dõi các ngón tay/con trỏ cho cả di đèn, chụm hai ngón và kéo xoay hướng rọi xiên.
  const activePointers = new Map();
  let rakingDrag = null;

  stageEl.addEventListener("pointerdown", (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {}

    if (state.raking && e.pointerType !== "touch" && activePointers.size === 1) {
      rakingDrag = { x: e.clientX, y: e.clientY, moved: false };
      return;
    }

    targetLamp = pointerToLamp(e);
    if (reducedMotion) lamp = [...targetLamp];
    journey = null;
    following = activePointers.size < 2;
    markDirty();
  });

  stageEl.addEventListener("pointermove", (e) => {
    if (rakingDrag && e.pointerType !== "touch" && (e.buttons & 1) === 1) {
      const dx = e.clientX - rakingDrag.x;
      const dy = e.clientY - rakingDrag.y;
      if (Math.hypot(dx, dy) > 4 || rakingDrag.moved) {
        rakingDrag.moved = true;
        const rect = stageEl.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const vx = lamp[0] - px;
        const vy = lamp[1] - py;
        if (Math.hypot(vx, vy) > 4) {
          state.rakingAngle = Math.atan2(vy, vx);
          markDirty();
        }
        return;
      }
    }

    if (activePointers.has(e.pointerId)) {
      const prevPoints = [...activePointers.values()];
      const prevDist =
        prevPoints.length === 2
          ? Math.hypot(
              prevPoints[0].x - prevPoints[1].x,
              prevPoints[0].y - prevPoints[1].y,
            )
          : 0;

      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

      if (prevDist > 0) {
        const nextPoints = [...activePointers.values()];
        const nextDist = Math.hypot(
          nextPoints[0].x - nextPoints[1].x,
          nextPoints[0].y - nextPoints[1].y,
        );
        if (nextDist > 0) {
          const rect = stageEl.getBoundingClientRect();
          const midX = (nextPoints[0].x + nextPoints[1].x) * 0.5 - rect.left;
          const midY = (nextPoints[0].y + nextPoints[1].y) * 0.5 - rect.top;
          zoomBy(nextDist / prevDist, midX, midY);
        }
        return;
      }
    }

    if (activePointers.size < 2) {
      targetLamp = pointerToLamp(e);
      if (reducedMotion) lamp = [...targetLamp];
      journey = null;
      following = true;
      markDirty();
    }
  });

  const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    if (rakingDrag && e.pointerType !== "touch") {
      if (!rakingDrag.moved) {
        targetLamp = pointerToLamp(e);
        if (reducedMotion) lamp = [...targetLamp];
        journey = null;
        markDirty();
      }
      rakingDrag = null;
    }
    if (e.pointerType === "touch") {
      following = false;
    }
  };

  stageEl.addEventListener("pointerup", endPointer);
  stageEl.addEventListener("pointercancel", endPointer);
  stageEl.addEventListener("pointerleave", () => {
    following = false;
  });

  stageEl.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY * 0.0016));
    },
    { passive: false },
  );

  stageEl.addEventListener("keydown", (e) => {
    if (!view) return;
    const stepMap = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const delta = stepMap[e.key];
    if (delta) {
      e.preventDefault();
      journey = null;
      targetLamp = [
        clamp(targetLamp[0] + delta[0] * 36, 0, view.w),
        clamp(targetLamp[1] + delta[1] * 36, 0, view.h),
      ];
      if (reducedMotion) lamp = [...targetLamp];
      following = true;
      clearTimeout(keyFollowTimer);
      keyFollowTimer = setTimeout(() => {
        following = false;
      }, 400);
      markDirty();
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomBy(1.25);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomBy(0.8);
    } else if (state.raking && (e.key === "[" || e.key === "]")) {
      e.preventDefault();
      state.rakingAngle += e.key === "[" ? -0.25 : 0.25;
      markDirty();
    }
  });

  btnNext.addEventListener("click", () => {
    goToSpot((state.tourIndex + 1) % spots.length);
  });
  btnPrev.addEventListener("click", () => {
    goToSpot((Math.max(state.tourIndex, 0) + spots.length - 1) % spots.length);
  });
  btnZoomIn.addEventListener("click", () => zoomBy(1.4));
  btnZoomOut.addEventListener("click", () => zoomBy(1 / 1.4));
  btnRaking.addEventListener("click", () => {
    state.raking = !state.raking;
    if (!state.raking) state.rakingAngle = DEFAULT_RAKING_ANGLE;
    updateUI();
    markDirty();
  });
  btnRoom.addEventListener("click", () => {
    state.roomLight = !state.roomLight;
    updateUI();
    markDirty();
  });

  function stampTrail(ix, iy, radiusCss) {
    const kx = 256 / imageSize.w;
    const rad = (radiusCss / view.scale) * kx * 1.05;
    const cx = ix * kx;
    const cy = iy * kx;
    const grad = trailCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    grad.addColorStop(0, "rgba(217,196,143,.16)");
    grad.addColorStop(0.55, "rgba(217,196,143,.10)");
    grad.addColorStop(1, "rgba(217,196,143,0)");
    trailCtx.fillStyle = grad;
    trailCtx.globalCompositeOperation = "lighten";
    trailCtx.fillRect(0, 0, 256, 188);
    trailCtx.globalCompositeOperation = "source-over";
  }

  function tick(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    if (view) {
      if (journey) {
        const j = journey;
        j.t = Math.min(1, j.t + dt / j.duration);
        const ease = j.t * j.t * (3 - 2 * j.t);
        const distRatio =
          Math.hypot(j.to.x - j.from.x, j.to.y - j.from.y) / imageSize.w;
        const arcScale = Math.exp(
          Math.log(j.from.scale) +
            (Math.log(j.to.scale) - Math.log(j.from.scale)) * ease -
            Math.sin(Math.PI * j.t) * Math.min(0.9, distRatio * 1.4),
        );
        view = clampView(
          {
            ...view,
            scale: clamp(arcScale, minScale, MAX_SCALE),
            x: j.from.x + (j.to.x - j.from.x) * ease,
            y: j.from.y + (j.to.y - j.from.y) * ease,
          },
          imageSize,
          marginFor(view.w),
        );
        const nextLamp = toScreen(
          j.lampFrom[0] + (j.lampTo[0] - j.lampFrom[0]) * ease,
          j.lampFrom[1] + (j.lampTo[1] - j.lampFrom[1]) * ease,
        );
        nextLamp[1] +=
          Math.abs(Math.sin(j.t * Math.PI * 4)) * -9 * Math.sin(j.t * Math.PI);
        lamp = nextLamp;
        targetLamp = [...nextLamp];
        markDirty();
        if (j.t >= 1) journey = null;
      } else {
        const alpha = reducedMotion ? 1 : 1 - Math.exp(-dt * 13);
        const dx = targetLamp[0] - lamp[0];
        const dy = targetLamp[1] - lamp[1];
        if (Math.abs(dx) + Math.abs(dy) > 0.05) {
          lamp[0] += dx * alpha;
          lamp[1] += dy * alpha;
          markDirty();
        }
        if (following) {
          const moved = follow(view, imageSize, lamp[0], lamp[1], dt, marginFor(view.w));
          if (moved.x !== view.x || moved.y !== view.y) {
            view = moved;
            markDirty();
          }
        }
      }

      if (introBrightness < 1) {
        introBrightness = reducedMotion ? 1 : Math.min(1, introBrightness + dt / 0.9);
        markDirty();
      }

      const targetRoom = state.roomLight ? 1 : 0;
      if (state.roomMix !== targetRoom) {
        state.roomMix = reducedMotion
          ? targetRoom
          : state.roomMix + clamp(targetRoom - state.roomMix, -dt / 0.7, dt / 0.7);
        markDirty();
      }

      const [ix, iy] = toImage(lamp[0], lamp[1]);
      const radius = Math.min(view.w, view.h) * (view.w < 620 ? 0.3 : 0.23);

      // Chỉ cập nhật lời kể khi dừng hoặc gần tới nơi để lời kể không nhảy loạn khi đang đi qua.
      if (!journey || journey.t > 0.9) {
        const look = watcher.step(now, ix, iy, view.scale);
        const spot = spots.find((s) => s.id === look.spot);
        const nextStory = !spot ? null : look.depth === "SEEN" ? spot.text : spot.far;
        let uiDirty = false;
        if (nextStory && nextStory !== state.story) {
          state.story = nextStory;
          uiDirty = true;
        }
        if (look.justFound) {
          state.found = look.found;
          renderFoundMarkers();
          if (state.found.length === spots.length && !state.finaleTriggered) {
            state.finaleTriggered = true;
            state.roomLight = true;
            markDirty();
          }
          uiDirty = true;
        }
        if (uiDirty) updateUI();
      }

      if (Math.abs(view.scale - state.scaleShown) > 0.002) {
        state.scaleShown = view.scale;
        updateUI();
      }

      // Đứng yên thì không vẽ bất kỳ khung hình WebGL nào.
      if (dirty) {
        dirty = false;
        if (stage.mode === "webgl") {
          tileManager.sync(view, dpr, { x: ix, y: iy }, now);
        }
        stampTrail(ix, iy, radius);
        const brightness =
          introBrightness *
          (1 + 0.28 * Math.max(0, Math.log2(view.scale / minScale)));
        stage.render({
          view,
          lamp,
          radius,
          raking: state.raking,
          rakingDir: [Math.cos(state.rakingAngle), Math.sin(state.rakingAngle)],
          roomLight: state.roomMix,
          brightness,
        });
      }
    }

    requestAnimationFrame(tick);
  }

  resize();
  new ResizeObserver(() => resize()).observe(stageEl);

  // Xuất số đo chỉ đọc để kiểm thử tự động (Playwright) đo ngân sách GPU, số ô, số khung vẽ.
  window.__PHONG_TRANH_TOI__ = {
    getStats: () => ({
      mode: stage.mode,
      drawCount: stage.drawCount,
      view: view ? { ...view } : null,
      lamp: [...lamp],
      foundCount: state.found.length,
      raking: state.raking,
      roomLight: state.roomLight,
      ...tileManager.getStats(),
    }),
  };

  requestAnimationFrame(tick);
}

boot().catch(() => {
  const storyEl = document.getElementById("loi-ke");
  if (storyEl) {
    storyEl.textContent = "Không tải được dữ liệu bức tranh. Thử tải lại trang.";
  }
});
