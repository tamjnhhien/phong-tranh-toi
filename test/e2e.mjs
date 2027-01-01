// Bộ test trình duyệt bắt buộc chạy trên dist/ dưới tiền tố /phong-tranh-toi/.
// Chạy: CHROME=/usr/bin/google-chrome node test/e2e.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const shotsDir = path.join(rootDir, "docs/shots");
fs.mkdirSync(shotsDir, { recursive: true });

const BASE = "/phong-tranh-toi/";
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function startServer() {
  const srv = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    let filePath = pathname.startsWith(BASE)
      ? path.resolve(distDir, "./" + pathname.slice(BASE.length))
      : "";
    if (
      filePath &&
      (filePath === distDir || filePath.startsWith(distDir + path.sep)) &&
      fs.existsSync(filePath) &&
      fs.statSync(filePath).isDirectory()
    ) {
      filePath = path.join(filePath, "index.html");
    }
    if (!filePath || !filePath.startsWith(distDir + path.sep) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(filePath)] ?? "application/octet-stream",
    });
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    srv.listen(0, "127.0.0.1", () => {
      resolve({
        srv,
        url: `http://127.0.0.1:${srv.address().port}${BASE}`,
      });
    });
  });
}

async function avgBrightness24(pngBuffer, cx, cy) {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const half = 12;
  const x0 = Math.max(0, Math.round(cx) - half);
  const y0 = Math.max(0, Math.round(cy) - half);
  const x1 = Math.min(info.width, x0 + 24);
  const y1 = Math.min(info.height, y0 + 24);
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * info.width + x) * info.channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      sum += 0.3 * r + 0.59 * g + 0.11 * b;
      count++;
    }
  }
  return count ? sum / count : 0;
}

const launchOpts = {
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
  ],
};

const { srv, url } = await startServer();
const browser = await chromium.launch(launchOpts);
const report = {};

try {
  // ------------------------------------------------------------------
  // 1. Đo điểm ảnh ở 1360px + dung lượng tải lúc mở + đứng yên không vẽ
  // ------------------------------------------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });

    let initialBytes = 0;
    const tileUrlsOpen = new Set();
    page.on("response", async (r) => {
      if (!r.url().startsWith(url)) return;
      if (r.url().includes("/tranh/")) tileUrlsOpen.add(r.url());
      try {
        const buf = await r.body();
        initialBytes += buf.length;
      } catch {}
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(1300);

    const openStats = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.equal(openStats.mode, "webgl", "Phải chạy chế độ WebGL2 trên Chromium");
    assert.ok(openStats.baseLoaded, "Mức thô nhất phải đã tải");

    report.initialBytes = initialBytes;
    report.openTileCount = tileUrlsOpen.size;
    console.log(
      `[1] Mở trang 1360px: ${(initialBytes / 1024).toFixed(1)} KB, ${tileUrlsOpen.size} ô tải ban đầu`,
    );

    // Đứng yên 600ms không vẽ thêm khung hình nào
    const drawsBeforeIdle = (await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats()))
      .drawCount;
    await page.waitForTimeout(600);
    const drawsAfterIdle = (await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats()))
      .drawCount;
    assert.equal(
      drawsAfterIdle,
      drawsBeforeIdle,
      `Đứng yên phải vẽ 0 khung (trước=${drawsBeforeIdle}, sau=${drawsAfterIdle})`,
    );
    console.log(`[1] Đứng yên: 0 khung mới (drawCount=${drawsAfterIdle})`);

    // Đo điểm ảnh ở 1360px:
    // - ptLit (2130, 2230): áo trắng & đám rạ sáng chỗ người ngủ trưa
    // - ptTest (900, 1750): vùng cánh đồng lúa xa đèn, đo TRƯỚC khi soi (chưa soi) và SAU khi soi rồi quay lại ptLit (đã soi)
    const stageBox = await page.locator("#tuong").boundingBox();
    const ptLit = await page.evaluate(() => {
      const s = window.__PHONG_TRANH_TOI__.getStats().view;
      return {
        x: (2130 - s.x) * s.scale + s.w / 2,
        y: (2230 - s.y) * s.scale + s.h / 2,
      };
    });
    const ptTest = await page.evaluate(() => {
      const s = window.__PHONG_TRANH_TOI__.getStats().view;
      return {
        x: (900 - s.x) * s.scale + s.w / 2,
        y: (1750 - s.y) * s.scale + s.h / 2,
      };
    });

    // Di thẳng tới ptLit (steps: 1 để không quét ngang qua ptTest)
    await page.mouse.move(stageBox.x + ptLit.x, stageBox.y + ptLit.y, { steps: 1 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(shotsDir, "man-hinh-1360.png") });

    const pngBefore = await page.locator("#tuong").screenshot();
    const brightLit = await avgBrightness24(pngBefore, ptLit.x, ptLit.y);
    const brightUnlit = await avgBrightness24(pngBefore, ptTest.x, ptTest.y);

    // Đưa đèn sang soi ptTest rồi quay lại đúng ptLit, đo lại chính điểm ptTest
    await page.mouse.move(stageBox.x + ptTest.x, stageBox.y + ptTest.y, { steps: 1 });
    await page.waitForTimeout(700);
    await page.mouse.move(stageBox.x + ptLit.x, stageBox.y + ptLit.y, { steps: 1 });
    await page.waitForTimeout(900);

    const pngAfter = await page.locator("#tuong").screenshot();
    const brightVisited = await avgBrightness24(pngAfter, ptTest.x, ptTest.y);

    console.log(
      `[1] Độ sáng 1360px: đang rọi=${brightLit.toFixed(1)} (>150), chưa soi=${brightUnlit.toFixed(1)} (<30), đã soi rồi bỏ đi=${brightVisited.toFixed(1)} (> chưa soi)`,
    );
    assert.ok(brightLit > 150, `Chỗ đang rọi phải > 150, đo được ${brightLit.toFixed(1)}`);
    assert.ok(
      brightUnlit < 30,
      `Chỗ chưa soi xa đèn phải < 30, đo được ${brightUnlit.toFixed(1)}`,
    );
    assert.ok(
      brightVisited > brightUnlit,
      `Chỗ đã soi rồi bỏ đi (${brightVisited.toFixed(1)}) phải sáng hơn chỗ chưa soi (${brightUnlit.toFixed(1)})`,
    );

    // Kiểm tra bàn phím: mũi tên, +, -
    await page.locator("#tuong").focus();
    const beforeKey = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("+");
    await page.waitForTimeout(300);
    const afterPlus = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.ok(afterPlus.view.scale > beforeKey.view.scale, "Phím + phải phóng to");
    assert.ok(afterPlus.lamp[0] > beforeKey.lamp[0], "Phím mũi tên phải dịch đèn");
    await page.keyboard.press("-");
    await page.waitForTimeout(200);
    const afterMinus = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.ok(afterMinus.view.scale < afterPlus.view.scale, "Phím - phải thu nhỏ");

    assert.deepEqual(errors, [], `Không được có lỗi console: ${errors.join("; ")}`);
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 2. "Đi tới" 11 lần đủ 11 chỗ + ảnh "Rọi xiên" ở chữ ký + giảm chuyển động
  // ------------------------------------------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 860 },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);

    // Với prefers-reduced-motion: reduce, bấm "Đi tới" phải nhảy thẳng không bay
    for (let i = 1; i <= 11; i++) {
      await page.click("#nut-toi");
      // Xác nhận nhảy ngay sau 1 khung hình (không mất 1.9s bay)
      await page.waitForTimeout(650);
      const st = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
      assert.equal(st.foundCount, i, `Sau bấm Đi tới lần ${i} phải thấy ${i} chỗ`);
    }

    const countText = await page.locator("#so-thay").textContent();
    assert.match(countText, /11 trong 11/, `Phải báo đủ 11 chỗ, nhận "${countText}"`);
    const markerCount = await page.locator("#dau-diem button").count();
    assert.equal(markerCount, 11, "Sơ đồ phải hiện đủ 11 chấm đã thấy");

    // Chỗ thứ 11 chính là Chữ ký (chu-ky). Tắt đèn phòng (nếu kết thúc đã bật) rồi bật Rọi xiên để chụp chữ ký!
    const roomPressed = await page.locator("#nut-phong").getAttribute("aria-pressed");
    if (roomPressed === "true") {
      await page.click("#nut-phong");
    }
    await page.click("#nut-xien");
    await page.waitForTimeout(700);
    // Đợi ô ảnh nét nhất tải xong quanh chữ ký
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(shotsDir, "man-hinh-xien-chu-ky.png") });
    console.log("[2] Đi tới 11/11 chỗ thành công (reduced-motion nhảy thẳng) & đã chụp Rọi xiên ở chữ ký");

    assert.deepEqual(errors, [], `Không được có lỗi console: ${errors.join("; ")}`);
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 3. Đếm ô tải khi mở, phóng gần tăng số ô, đi khắp tranh không vượt ngân sách GPU
  // ------------------------------------------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 860 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    const loadedTileUrls = new Set();
    page.on("response", (r) => {
      if (r.url().includes("/tranh/") && r.url().endsWith("/default.jpg") && r.status() === 200) {
        loadedTileUrls.add(r.url());
      }
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const countOpen = loadedTileUrls.size;

    // Phóng to tới mức gần nhất (scale = 3)
    for (let i = 0; i < 8; i++) {
      await page.click("#nut-vao");
      await page.waitForTimeout(150);
    }
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    const countZoomed = loadedTileUrls.size;
    assert.ok(
      countZoomed > countOpen,
      `Phóng gần phải tăng số ô đã tải (mở=${countOpen}, phóng=${countZoomed})`,
    );

    // Đi khắp bức tranh ở mức gần nhất (lưới 6×4 điểm) bằng cách di đèn ra mép và nhảy tới các điểm
    let maxGpuObserved = 0;
    let maxTilesObserved = 0;
    let budget = 0;
    const stageBox = await page.locator("#tuong").boundingBox();

    // Duyệt qua toàn bộ 11 spots và phóng hết cỡ ở từng vùng + rê mép để ép nạp nhiều ô level 0
    for (let i = 0; i < 11; i++) {
      await page.click("#nut-toi");
      await page.waitForTimeout(300);
      for (let z = 0; z < 4; z++) await page.click("#nut-vao");
      await page.mouse.move(stageBox.x + 20, stageBox.y + 20);
      await page.waitForTimeout(350);
      await page.mouse.move(stageBox.x + stageBox.width - 20, stageBox.y + stageBox.height - 20);
      await page.waitForTimeout(350);
      const st = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
      budget = st.gpuBudget;
      if (st.peakGpuBytes > maxGpuObserved) maxGpuObserved = st.peakGpuBytes;
      if (st.peakCachedTiles > maxTilesObserved) maxTilesObserved = st.peakCachedTiles;
      assert.ok(
        st.gpuBytes <= st.gpuBudget,
        `Bộ nhớ GPU vượt ngân sách: ${st.gpuBytes} > ${st.gpuBudget}`,
      );
    }

    const finalStats = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.ok(
      finalStats.peakGpuBytes <= finalStats.gpuBudget,
      `Đỉnh GPU vượt ngân sách: ${finalStats.peakGpuBytes} > ${finalStats.gpuBudget}`,
    );

    report.zoomedTileCount = loadedTileUrls.size;
    report.peakCachedTiles = Math.max(maxTilesObserved, finalStats.peakCachedTiles);
    report.peakGpuBytes = Math.max(maxGpuObserved, finalStats.peakGpuBytes);
    report.gpuBudget = budget;
    console.log(
      `[3a] Desktop 64 MB — Ô tải: mở=${countOpen}, phóng=${countZoomed}, tổng duyệt=${loadedTileUrls.size}; đỉnh GPU=${(report.peakGpuBytes / (1024 * 1024)).toFixed(2)} MB / ${(budget / (1024 * 1024)).toFixed(0)} MB (${report.peakCachedTiles} ô trong cache)`,
    );
    await ctx.close();

    // 3b. Máy cảm ứng (ngân sách 32 MB): đi khắp 11 điểm ở mức gần nhất để ép kích hoạt deleteTexture và không vượt 32 MB
    const tCtx = await browser.newContext({
      viewport: { width: 680, height: 780 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
    });
    const tPage = await tCtx.newPage();
    await tPage.goto(url, { waitUntil: "networkidle" });
    await tPage.waitForTimeout(400);
    for (let i = 0; i < 11; i++) {
      await tPage.click("#nut-toi");
      for (let z = 0; z < 5; z++) await tPage.click("#nut-vao");
      await tPage.waitForLoadState("networkidle");
      await tPage.waitForTimeout(200);
      const st = await tPage.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
      assert.ok(
        st.gpuBytes <= st.gpuBudget,
        `Cảm ứng GPU vượt ngân sách 32 MB: ${st.gpuBytes} > ${st.gpuBudget}`,
      );
    }
    const tFinal = await tPage.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.equal(tFinal.gpuBudget, 32 * 1024 * 1024, "Máy cảm ứng phải có ngân sách 32 MB");
    assert.ok(
      tFinal.peakGpuBytes <= tFinal.gpuBudget,
      `Cảm ứng đỉnh GPU vượt ngân sách: ${tFinal.peakGpuBytes} > ${tFinal.gpuBudget}`,
    );
    assert.ok(
      tFinal.deletedTextureCount > 0,
      `Phải gọi gl.deleteTexture khi đi khắp tranh vượt 32 MB (deleted=${tFinal.deletedTextureCount})`,
    );
    report.touchPeakCachedTiles = tFinal.peakCachedTiles;
    report.touchPeakGpuBytes = tFinal.peakGpuBytes;
    report.touchDeletedTextures = tFinal.deletedTextureCount;
    console.log(
      `[3b] Cảm ứng 32 MB — đỉnh GPU=${(tFinal.peakGpuBytes / (1024 * 1024)).toFixed(2)} MB / 32 MB (${tFinal.peakCachedTiles} ô), đã gọi deleteTexture ${tFinal.deletedTextureCount} lần`,
    );
    await tCtx.close();

    // 3c. Máy tính bảng cỡ iPad: bật đèn phòng thì không góc nào được mờ vì thiếu ô.
    const pCtx = await browser.newContext({
      viewport: { width: 820, height: 1180 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
      reducedMotion: "reduce",
    });
    const pPage = await pCtx.newPage();
    await pPage.goto(url, { waitUntil: "networkidle" });
    await pPage.tap("#nut-phong");
    await pPage.waitForTimeout(1500);
    const pSt = await pPage.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    assert.equal(pSt.missingTiles, 0, `Máy tính bảng thiếu ${pSt.missingTiles} ô, tranh bị mờ từng mảng`);
    assert.ok(pSt.peakGpuBytes <= pSt.gpuBudget);
    console.log(`[3c] Máy tính bảng: đủ ô, đỉnh GPU=${(pSt.peakGpuBytes / 1048576).toFixed(1)} MB / ${pSt.gpuBudget / 1048576} MB`);
    await pCtx.close();
  }

  // 3d. Phóng sát: bước nhảy tại ranh giới ô không được lớn hơn hẳn các vạch điểm ảnh lân cận.
  {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    await page.click("#nut-phong");
    for (let i = 0; i < 9; i++) await page.click("#nut-vao");
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    const { view: v } = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    const { data, info } = await sharp(await page.locator("#tuong canvas").first().screenshot()).greyscale().raw().toBuffer({ resolveWithObject: true });
    const P = v.scale * 2;
    let checked = 0;
    for (const [axis, c, span] of [["x", v.x, v.w], ["y", v.y, v.h]]) {
      const edge = 512 * Math.round(c / 512);
      const at = ((edge - c) * v.scale + span / 2) * 2;
      if (at < 20 * P || at > span * 2 - 20 * P) continue;
      const other = axis === "x" ? info.height : info.width;
      const jump = (i) => {
        let sum = 0;
        for (let j = 0; j < other; j++) {
          const a = axis === "x" ? j * info.width + i : i * info.width + j;
          sum += Math.abs(data[a * info.channels] - data[(a + (axis === "x" ? 1 : info.width)) * info.channels]);
        }
        return sum / other;
      };
      const peak = (k) => {
        let m = 0;
        for (let i = Math.floor(at + k * P - P / 2); i <= at + k * P + P / 2; i++) m = Math.max(m, jump(i));
        return m;
      };
      const near = [];
      for (let k = -16; k <= 16; k++) if (k) near.push(peak(k));
      near.sort((a, b) => a - b);
      const ratio = peak(0) / near[16];
      assert.ok(ratio < 1.8, `Lộ đường nối ô theo trục ${axis}: gấp ${ratio.toFixed(2)} lần lân cận`);
      console.log(`[3d] Ranh giới ô trục ${axis}: ${ratio.toFixed(2)} lần lân cận (dưới 1,8 là không thấy)`);
      checked++;
    }
    assert.ok(checked > 0, "Phải có ít nhất một ranh giới ô trong khung để đo");
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 4. Cảm ứng thật với hasTouch: đèn cao hơn ngón 84px, 2 ngón phóng to, ra mép trôi khung
  // ------------------------------------------------------------------
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(1100);
    const cdp = await ctx.newCDPSession(page);
    const box = await page.locator("#tuong").boundingBox();

    // 4a. Một ngón chạm: đèn phải nằm cao hơn ngón tay 84px
    const touchX = Math.round(box.x + box.width * 0.5);
    const touchY = Math.round(box.y + box.height * 0.65);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: touchX, y: touchY, id: 1 }],
    });
    await page.waitForTimeout(700);
    const afterTouch = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
    const expectedLampY = touchY - box.y - 84;
    assert.ok(
      Math.abs(afterTouch.lamp[1] - expectedLampY) < 12,
      `Đèn cảm ứng phải cao hơn ngón tay 84px (mong ~${expectedLampY}, đo ${afterTouch.lamp[1].toFixed(1)})`,
    );

    // 4b. Di ngón tay ra gần mép phải -> khung nhìn phải trôi theo
    const viewBeforeEdge = afterTouch.view.x;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: Math.round(box.x + box.width - 10), y: touchY, id: 1 }],
    });
    await page.waitForTimeout(700);
    const viewAfterEdge = (await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats()))
      .view.x;
    assert.ok(
      viewAfterEdge > viewBeforeEdge + 5,
      `Đèn ra mép phải khung phải trôi (trước=${viewBeforeEdge.toFixed(1)}, sau=${viewAfterEdge.toFixed(1)})`,
    );
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    // 4c. Hai ngón tách ra (pinch out) -> phóng to
    const scaleBeforePinch = (await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats()))
      .view.scale;
    const midX = Math.round(box.x + box.width * 0.5);
    const midY = Math.round(box.y + box.height * 0.5);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: midX - 30, y: midY, id: 1 },
        { x: midX + 30, y: midY, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: midX - 95, y: midY, id: 1 },
        { x: midX + 95, y: midY, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
    const scaleAfterPinch = (await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats()))
      .view.scale;
    assert.ok(
      scaleAfterPinch > scaleBeforePinch * 1.2,
      `Hai ngón tách ra phải phóng to (trước=${scaleBeforePinch.toFixed(3)}, sau=${scaleAfterPinch.toFixed(3)})`,
    );

    // Chụp kiểm ảnh 360px & 820px
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shotsDir, "man-hinh-360.png") });

    console.log(
      `[4] Cảm ứng thật (hasTouch): lampY=${afterTouch.lamp[1].toFixed(1)} (mong ${expectedLampY}), trôi mép=${(viewAfterEdge - viewBeforeEdge).toFixed(1)}px, pinch scale ${scaleBeforePinch.toFixed(2)} -> ${scaleAfterPinch.toFixed(2)}`,
    );
    assert.deepEqual(errors, [], `Không được có lỗi console: ${errors.join("; ")}`);
    await ctx.close();
  }

  // Chụp thêm màn hình 820px
  {
    const ctx = await browser.newContext({ viewport: { width: 820, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(shotsDir, "man-hinh-820.png") });
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 5. Mất và phục hồi ngữ cảnh WebGL
  // ------------------------------------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
    });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);

    const recovered = await page.evaluate(async () => {
      const canvas = document.querySelector("#tuong canvas");
      const gl = canvas.getContext("webgl2");
      const ext = gl.getExtension("WEBGL_lose_context");
      if (!ext) return false;
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 150));
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 500));
      return window.__PHONG_TRANH_TOI__.getStats().baseLoaded;
    });
    assert.ok(recovered, "Phải tự dựng lại được sau webglcontextlost/restored");
    assert.deepEqual(errors, [], `Không được có lỗi console khi mất ngữ cảnh: ${errors.join("; ")}`);
    console.log("[5] Mất/phục hồi ngữ cảnh WebGL thành công, 0 lỗi console");
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 6. Tắt WebGL hoàn toàn: không lỗi console, vẫn xem được tranh và nghe lời kể
  // ------------------------------------------------------------------
  {
    const noGlBrowser = await chromium.launch({
      ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
      args: ["--disable-webgl", "--disable-webgl2"],
    });
    try {
      const ctx = await noGlBrowser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
      });

      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForTimeout(600);

      const st = await page.evaluate(() => window.__PHONG_TRANH_TOI__.getStats());
      assert.equal(st.mode, "fallback", "Tắt WebGL phải rơi sang chế độ fallback");
      const imgWidth = await page.evaluate(
        () => document.querySelector(".fallback-frame img")?.naturalWidth || 0,
      );
      assert.ok(imgWidth > 0, "Chế độ fallback phải tải và hiện được ảnh tranh");

      await page.click("#nut-toi");
      await page.waitForTimeout(2600);
      const story = await page.locator("#loi-ke").textContent();
      assert.match(story, /ngủ thật rồi/, "Tắt WebGL vẫn phải hiện lời kể");

      assert.deepEqual(errors, [], `Tắt WebGL không được có lỗi console: ${errors.join("; ")}`);
      console.log("[6] Tắt WebGL: chế độ fallback hoạt động, ảnh hiện tốt, lời kể chạy, 0 lỗi console");
      await ctx.close();
    } finally {
      await noGlBrowser.close();
    }
  }

  console.log("\n=== TÓM TẮT SỐ ĐO E2E ===");
  console.log(JSON.stringify(report, null, 2));
  console.log("✓ Toàn bộ test trình duyệt bắt buộc đã qua!");
} finally {
  await browser.close();
  srv.close();
}
