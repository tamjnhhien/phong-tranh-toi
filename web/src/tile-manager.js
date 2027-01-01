// Quản lý tải ô IIIF theo nhu cầu và giữ ngân sách bộ nhớ GPU theo planCache.
import { Texture } from "ogl";
import { pyramid, pickLevel, tileAt, wantedTiles, planCache } from "./core-client.js";

const MAX_CONCURRENT = 6;

export class TileManager {
  constructor({ serviceBase, size, tileSize, isTouch, onTileReady, onBaseReady }) {
    this.serviceBase = serviceBase.replace(/\/+$/, "");
    this.size = size;
    this.tileSize = tileSize;
    this.levels = pyramid(size, tileSize);
    this.baseLevel = this.levels.length - 1;
    this.base = [];
    for (let r = 0; r < this.levels[this.baseLevel].rows; r++) {
      for (let c = 0; c < this.levels[this.baseLevel].cols; c++) {
        this.base.push(tileAt(size, tileSize, this.levels, this.baseLevel, c, r));
      }
    }
    this.baseUrls = new Set(this.base.map((t) => t.url));
    // Trọn mức nét nhất nặng 40 MB. Máy tính bảng có thể thấy gần hết mức đó cùng lúc, nên 32 MB là thiếu: góc tranh bị mờ.
    const tablet = Math.min(window.innerWidth, window.innerHeight) >= 700;
    this.budget = (isTouch ? (tablet ? 48 : 32) : 64) * 1024 * 1024;
    this.onTileReady = onTileReady;
    this.onBaseReady = onBaseReady;

    this.gl = null;
    this.cache = new Map(); // url -> { tile, texture, bytes, used }
    this.inFlight = new Map(); // url -> AbortController
    this.queue = []; // danh sách ưu tiên đang chờ tải
    this.tileMeta = new Map();
    for (let l = 0; l < this.levels.length; l++) {
      for (let r = 0; r < this.levels[l].rows; r++) {
        for (let c = 0; c < this.levels[l].cols; c++) {
          const t = tileAt(size, tileSize, this.levels, l, c, r);
          this.tileMeta.set(t.url, t);
        }
      }
    }

    this.currentLevel = this.baseLevel;
    this.currentGpuBytes = 0;
    this.peakGpuBytes = 0;
    this.peakCachedTiles = 0;
    this.totalLoadedTiles = 0;
    this.deletedTextureCount = 0;
    this.abortedCount = 0;
    this.baseLoaded = false;
    this.lastWanted = this.base;
  }

  attachGL(gl) {
    this.gl = gl;
    this.baseLoaded = false;
    this.cache.clear();
    this.currentGpuBytes = 0;
    this.abortAll();
    // Màn hình đầu chỉ chờ đúng mức ảnh thô nhất để không bị chặn bởi ảnh lớn.
    this.queue = this.base.map((t) => t.url);
    this.#pumpQueue();
  }

  handleContextLost() {
    this.gl = null;
    this.abortAll();
    this.cache.clear();
    this.currentGpuBytes = 0;
  }

  abortAll() {
    for (const ctrl of this.inFlight.values()) {
      ctrl.abort();
      this.abortedCount++;
    }
    this.inFlight.clear();
    this.queue = [];
  }

  tileRect(tile) {
    const factor = this.levels[tile.level].factor;
    const span = this.tileSize * factor;
    const x0 = tile.col * span;
    const y0 = tile.row * span;
    return {
      x0,
      y0,
      x1: Math.min(x0 + span, this.size.w),
      y1: Math.min(y0 + span, this.size.h),
    };
  }

  /** Tính mức chi tiết và lập kế hoạch tải/bỏ ô theo khung nhìn hiện tại. */
  sync(view, dpr, lightImg, now) {
    if (!this.gl) return;
    const level = pickLevel(this.levels, view.scale, dpr);
    this.currentLevel = level;
    const wanted = wantedTiles(
      this.size,
      this.tileSize,
      this.levels,
      level,
      view,
      lightImg,
    );
    this.lastWanted = wanted;

    // Đánh dấu thời gian dùng gần nhất cho các ô đang cần để tránh bị planCache loại nhầm.
    for (const t of this.base) {
      const entry = this.cache.get(t.url);
      if (entry) entry.used = now;
    }
    for (const t of wanted) {
      const entry = this.cache.get(t.url);
      if (entry) entry.used = now;
    }

    const cachedList = this.#cachedArray();
    const plan = planCache(cachedList, this.base, wanted, this.budget);

    // Xóa thật texture trên GPU bằng deleteTexture ngay khi planCache chỉ định bỏ.
    for (const url of plan.drop) {
      this.#evict(url);
    }

    // Hủy các lượt tải ô đã trôi ra khỏi khung nhìn.
    const loadSet = new Set(plan.load);
    for (const [url, ctrl] of this.inFlight.entries()) {
      if (!loadSet.has(url) && !this.baseUrls.has(url)) {
        ctrl.abort();
        this.inFlight.delete(url);
        this.abortedCount++;
      }
    }

    this.queue = plan.load.filter((url) => !this.cache.has(url) && !this.inFlight.has(url));
    this.#pumpQueue();
  }

  /**
   * Các ô đã có trên GPU theo thứ tự vẽ chồng: mức thô, rồi các mức nét hơn còn sót lại, sau cùng là mức đang cần.
   * Nhờ vậy lúc lùi ra xa, chỗ chưa tải xong vẫn hiện bằng ô nét cũ thay vì nhòe đi.
   */
  getDrawableTiles() {
    const out = [];
    const order = [];
    for (let l = this.baseLevel; l > this.currentLevel; l--) order.push(l);
    for (let l = 0; l < this.currentLevel; l++) order.push(l);
    order.push(this.currentLevel);
    for (const l of order) {
      for (const entry of this.cache.values()) {
        if (entry.tile.level === l) {
          out.push(entry);
        }
      }
    }
    return out;
  }

  getStats() {
    return {
      currentLevel: this.currentLevel,
      cachedTiles: this.cache.size,
      missingTiles: this.lastWanted.filter((t) => !this.cache.has(t.url)).length,
      peakCachedTiles: this.peakCachedTiles,
      gpuBytes: this.currentGpuBytes,
      peakGpuBytes: this.peakGpuBytes,
      gpuBudget: this.budget,
      totalLoadedTiles: this.totalLoadedTiles,
      deletedTextureCount: this.deletedTextureCount,
      abortedCount: this.abortedCount,
      baseLoaded: this.baseLoaded,
    };
  }

  #cachedArray() {
    const arr = [];
    for (const [url, entry] of this.cache.entries()) {
      arr.push({ url, bytes: entry.bytes, used: entry.used });
    }
    return arr;
  }

  #evict(url) {
    const entry = this.cache.get(url);
    if (!entry) return;
    if (this.gl && entry.texture?.texture) {
      this.gl.deleteTexture(entry.texture.texture);
      this.deletedTextureCount++;
    }
    this.cache.delete(url);
    this.currentGpuBytes = Math.max(0, this.currentGpuBytes - entry.bytes);
  }

  #pumpQueue() {
    if (!this.gl) return;
    while (this.inFlight.size < MAX_CONCURRENT && this.queue.length > 0) {
      const url = this.queue.shift();
      if (this.cache.has(url) || this.inFlight.has(url)) continue;
      this.#fetchTile(url);
    }
  }

  async #fetchTile(url) {
    const tile = this.tileMeta.get(url);
    if (!tile || !this.gl) return;
    const ctrl = new AbortController();
    this.inFlight.set(url, ctrl);

    const fullUrl = `${this.serviceBase}/${url}`;
    try {
      const res = await fetch(fullUrl, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} cho ô ${url}`);
      const blob = await res.blob();
      if (ctrl.signal.aborted || !this.gl) return;

      const img = await decodeBlob(blob);
      if (ctrl.signal.aborted || !this.gl) {
        if (typeof img.close === "function") img.close();
        return;
      }

      // Kiểm tra lại ngân sách trước khi đẩy texture mới lên GPU đề phòng nhiều ô về cùng lúc.
      if (!this.baseUrls.has(url) && this.currentGpuBytes + tile.bytes > this.budget) {
        const plan = planCache(this.#cachedArray(), this.base, this.lastWanted, this.budget);
        for (const dropUrl of plan.drop) {
          this.#evict(dropUrl);
        }
        if (this.currentGpuBytes + tile.bytes > this.budget) {
          // Vẫn vượt ngân sách thì bỏ qua ô xa đèn này thay vì tràn bộ nhớ GPU.
          if (typeof img.close === "function") img.close();
          return;
        }
      }

      const gl = this.gl;
      const texture = new Texture(gl, {
        image: img,
        flipY: false,
        generateMipmaps: true,
        minFilter: gl.LINEAR_MIPMAP_LINEAR,
        magFilter: gl.LINEAR,
        wrapS: gl.CLAMP_TO_EDGE,
        wrapT: gl.CLAMP_TO_EDGE,
      });
      texture.update();
      if (typeof img.close === "function") img.close();

      this.cache.set(url, {
        tile,
        texture,
        bytes: tile.bytes,
        used: performance.now(),
      });
      this.currentGpuBytes += tile.bytes;
      this.totalLoadedTiles++;
      if (this.currentGpuBytes > this.peakGpuBytes) {
        this.peakGpuBytes = this.currentGpuBytes;
      }
      if (this.cache.size > this.peakCachedTiles) {
        this.peakCachedTiles = this.cache.size;
      }

      if (!this.baseLoaded && this.base.every((b) => this.cache.has(b.url))) {
        this.baseLoaded = true;
        this.onBaseReady?.();
      }
      this.onTileReady?.(tile);
    } catch (err) {
      if (err?.name !== "AbortError") {
        // Không ném lỗi chưa bắt ra console khi người dùng hủy hoặc mất ngữ cảnh.
      }
    } finally {
      if (this.inFlight.get(url) === ctrl) {
        this.inFlight.delete(url);
      }
      this.#pumpQueue();
    }
  }
}

async function decodeBlob(blob) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(blob);
  }
  const objectUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(objectUrl);
      reject(e);
    };
    img.src = objectUrl;
  });
}
