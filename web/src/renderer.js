// Hai bộ vẽ cho khung tường:
// 1. WebGLRenderer (OGL + hai lượt shader: ô IIIF -> RenderTarget -> shader đèn).
// 2. FallbackRenderer (ảnh thường + CSS mask khi trình duyệt không có WebGL2).
import { Renderer, Geometry, Program, Mesh, RenderTarget, Texture, Triangle } from "ogl";
import { TILE_VS, TILE_FS, LIGHT_VS, LIGHT_FS } from "./shaders.js";

// RenderTarget rộng hơn màn hình vài điểm, đủ chỗ cho viền lấy mẫu khi ghép ô ở cỡ 1:1.
const RT_PAD = 4;

export class WebGLStage {
  constructor({ container, trailCanvas, imageSize, tileManager, onContextChange }) {
    this.container = container;
    this.trailCanvas = trailCanvas;
    this.imageSize = imageSize;
    this.tileManager = tileManager;
    this.onContextChange = onContextChange;

    this.mode = "webgl";
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.container.append(this.canvas);

    this.contextLost = false;
    this.drawCount = 0;
    this.dpr = 1;
    this.width = 1;
    this.height = 1;

    this.#initOGL();
    this.#bindContextEvents();
  }

  static isSupported() {
    try {
      const testCanvas = document.createElement("canvas");
      const gl = testCanvas.getContext("webgl2", { antialias: false });
      if (!gl) return false;
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return true;
    } catch {
      return false;
    }
  }

  #initOGL() {
    this.renderer = new Renderer({
      canvas: this.canvas,
      webgl: 2,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      dpr: Math.min(window.devicePixelRatio || 1, 2),
      preserveDrawingBuffer: false,
    });
    const gl = this.renderer.gl;
    if (!gl || !this.renderer.isWebgl2) {
      throw new Error("Không khởi tạo được ngữ cảnh WebGL2");
    }
    this.gl = gl;

    // Lưới hình vuông đơn vị [0, 1]^2 để vẽ từng ô ảnh vào RenderTarget ở lượt 1.
    const quadGeom = new Geometry(gl, {
      position: {
        size: 2,
        data: new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      },
    });
    this.tileProgram = new Program(gl, {
      vertex: TILE_VS,
      fragment: TILE_FS,
      uniforms: {
        uTile: { value: null },
        uRect: { value: new Float32Array([0, 0, 1, 1]) },
      },
      depthTest: false,
      depthWrite: false,
      cullFace: null,
    });
    this.tileMesh = new Mesh(gl, { geometry: quadGeom, program: this.tileProgram });

    this.renderTarget = new RenderTarget(gl, {
      width: Math.max(1, Math.round(this.width * this.dpr)) + RT_PAD,
      height: Math.max(1, Math.round(this.height * this.dpr)) + RT_PAD,
      depth: false,
      stencil: false,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
      wrapS: gl.CLAMP_TO_EDGE,
      wrapT: gl.CLAMP_TO_EDGE,
    });

    this.trailTexture = new Texture(gl, {
      image: this.trailCanvas,
      flipY: false,
      generateMipmaps: false,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
      wrapS: gl.CLAMP_TO_EDGE,
      wrapT: gl.CLAMP_TO_EDGE,
    });

    // Lưới tam giác phủ kín màn hình cho lượt 2 đọc RenderTarget và tính ánh đèn.
    const screenGeom = new Triangle(gl);
    this.lightProgram = new Program(gl, {
      vertex: LIGHT_VS,
      fragment: LIGHT_FS,
      uniforms: {
        tranh: { value: this.renderTarget.texture },
        nho: { value: this.trailTexture },
        goc: { value: new Float32Array([0, 0]) },
        rong: { value: new Float32Array([1, 1]) },
        dung: { value: new Float32Array([1, 1]) },
        rt: { value: new Float32Array([1, 1]) },
        khung: { value: new Float32Array([1, 1]) },
        anh: { value: new Float32Array([this.imageSize.w, this.imageSize.h]) },
        tam: { value: new Float32Array([this.imageSize.w / 2, this.imageSize.h / 2]) },
        ti: { value: 0.25 },
        dpr: { value: 1 },
        bk: { value: 180 },
        xien: { value: 0 },
        xienDir: { value: new Float32Array([-0.906, -0.423]) },
        phong: { value: 0 },
        sang: { value: 1 },
        den: { value: new Float32Array([0, 0]) },
      },
      depthTest: false,
      depthWrite: false,
      cullFace: null,
    });
    this.lightMesh = new Mesh(gl, { geometry: screenGeom, program: this.lightProgram });

    this.tileManager.attachGL(gl);
  }

  #bindContextEvents() {
    this.onLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.tileManager.handleContextLost();
      this.onContextChange?.(false);
    };
    this.onRestored = () => {
      this.contextLost = false;
      this.#initOGL();
      this.resize(this.width, this.height, this.dpr);
      this.onContextChange?.(true);
    };
    this.canvas.addEventListener("webglcontextlost", this.onLost, false);
    this.canvas.addEventListener("webglcontextrestored", this.onRestored, false);
  }

  resize(width, height, dpr) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.dpr = dpr;
    if (this.contextLost || !this.renderer) return;

    this.renderer.dpr = dpr;
    this.renderer.setSize(this.width, this.height);
    const pw = Math.max(1, Math.round(this.width * dpr));
    const ph = Math.max(1, Math.round(this.height * dpr));
    this.renderTarget.setSize(pw + RT_PAD, ph + RT_PAD);
  }

  render({ view, lamp, radius, raking, rakingDir, roomLight, brightness }) {
    if (this.contextLost || !this.gl) return;
    const gl = this.gl;

    // Lượt 1: vẽ các ô IIIF đã tải (mức thô trước, mức nét sau) vào RenderTarget cỡ màn hình.
    this.renderer.bindFramebuffer(this.renderTarget);
    this.renderer.setViewport(this.renderTarget.width, this.renderTarget.height);
    gl.clearColor(0.078, 0.067, 0.059, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Phóng quá cỡ điểm ảnh gốc mà kéo giãn từng ô thì mép ô không hòa được với ô kề, lộ đường nối.
    // Vì vậy lúc đó ghép ô ở đúng cỡ 1:1, rồi lượt 2 mới phóng cả tấm đã liền. Chưa phóng quá thì ghép ở cỡ màn hình.
    const perPixel = view.scale * this.dpr; // điểm vật lý cho một điểm ảnh
    const native = perPixel > 1;
    const halfW = view.w / 2 / view.scale;
    const halfH = view.h / 2 / view.scale;
    const ox = native ? Math.floor(view.x - halfW) - 1 : view.x - halfW;
    const oy = native ? Math.floor(view.y - halfH) - 1 : view.y - halfH;
    const spanW = native ? Math.ceil(halfW * 2) + 3 : halfW * 2;
    const spanH = native ? Math.ceil(halfH * 2) + 3 : halfH * 2;
    const usedW = native ? spanW : this.renderTarget.width - RT_PAD;
    const usedH = native ? spanH : this.renderTarget.height - RT_PAD;
    this.renderer.setViewport(usedW, usedH);

    const tiles = this.tileManager.getDrawableTiles();
    const uRect = this.tileProgram.uniforms.uRect.value;
    for (const entry of tiles) {
      const r = this.tileManager.tileRect(entry.tile);
      uRect[0] = ((r.x0 - ox) / spanW) * 2.0 - 1.0;
      uRect[1] = 1.0 - ((r.y0 - oy) / spanH) * 2.0;
      uRect[2] = ((r.x1 - ox) / spanW) * 2.0 - 1.0;
      uRect[3] = 1.0 - ((r.y1 - oy) / spanH) * 2.0;

      this.tileProgram.uniforms.uTile.value = entry.texture;
      this.tileMesh.draw();
    }

    // Lượt 2: đọc RenderTarget lượt 1 qua shader đèn pin toàn màn hình.
    this.renderer.bindFramebuffer({ target: gl.FRAMEBUFFER, buffer: null });
    this.renderer.setViewport(gl.canvas.width, gl.canvas.height);

    this.trailTexture.needsUpdate = true;
    const u = this.lightProgram.uniforms;
    u.tranh.value = this.renderTarget.texture;
    u.goc.value[0] = ox;
    u.goc.value[1] = oy;
    u.rong.value[0] = spanW;
    u.rong.value[1] = spanH;
    u.dung.value[0] = usedW;
    u.dung.value[1] = usedH;
    u.rt.value[0] = this.renderTarget.width;
    u.rt.value[1] = this.renderTarget.height;
    u.khung.value[0] = view.w;
    u.khung.value[1] = view.h;
    u.tam.value[0] = view.x;
    u.tam.value[1] = view.y;
    u.ti.value = view.scale;
    u.dpr.value = this.dpr;
    u.bk.value = radius;
    u.xien.value = raking ? 1.0 : 0.0;
    u.xienDir.value[0] = rakingDir[0];
    u.xienDir.value[1] = rakingDir[1];
    u.phong.value = roomLight;
    u.sang.value = brightness;
    u.den.value[0] = lamp[0];
    u.den.value[1] = lamp[1];

    this.lightMesh.draw();
    this.drawCount++;
  }

  destroy() {
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    this.tileManager.handleContextLost();
    this.canvas.remove();
  }
}

export class FallbackStage {
  constructor({ container, imageSize, baseTileUrl, title, onBaseReady }) {
    this.container = container;
    this.imageSize = imageSize;
    this.mode = "fallback";
    this.drawCount = 0;

    this.wrap = document.createElement("div");
    this.wrap.className = "fallback-stage";

    this.frame = document.createElement("div");
    this.frame.className = "fallback-frame";

    this.img = document.createElement("img");
    this.img.src = baseTileUrl;
    this.img.alt = title;
    this.img.draggable = false;
    this.img.addEventListener("load", () => onBaseReady?.(), { once: true });

    this.maskLayer = document.createElement("div");
    this.maskLayer.className = "fallback-mask";
    this.maskLayer.setAttribute("aria-hidden", "true");

    this.frame.append(this.img);
    this.wrap.append(this.frame, this.maskLayer);
    this.container.append(this.wrap);
  }

  resize() {}

  render({ view, lamp, radius, roomLight }) {
    const left = (0 - view.x) * view.scale + view.w * 0.5;
    const top = (0 - view.y) * view.scale + view.h * 0.5;
    const w = this.imageSize.w * view.scale;
    const h = this.imageSize.h * view.scale;

    this.frame.style.width = `${w}px`;
    this.frame.style.height = `${h}px`;
    this.frame.style.transform = `translate3d(${left}px, ${top}px, 0)`;

    const darkAlpha = (1 - roomLight) * 0.94;
    const rInner = Math.round(radius * 0.45);
    const rOuter = Math.round(radius * 1.45);
    const gx = Math.round(lamp[0]);
    const gy = Math.round(lamp[1]);

    // Dùng CSS mask để khoét quầng sáng tròn quanh vị trí đèn khi không có WebGL.
    this.maskLayer.style.opacity = String(darkAlpha.toFixed(3));
    const grad = `radial-gradient(circle at ${gx}px ${gy}px, transparent ${rInner}px, rgba(0,0,0,1) ${rOuter}px)`;
    this.maskLayer.style.maskImage = grad;
    this.maskLayer.style.webkitMaskImage = grad;
    this.drawCount++;
  }

  destroy() {
    this.wrap.remove();
  }
}
