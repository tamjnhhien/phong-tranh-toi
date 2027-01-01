import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  pyramid,
  pickLevel,
  tileAt,
  wantedTiles,
  planCache,
  fitScale,
  clampView,
  zoomAt,
  follow,
  createWatcher,
  checkArtwork,
} from "./index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const expected = JSON.parse(
  fs.readFileSync(path.join(rootDir, "docs/design/expected.json"), "utf8"),
);
const artwork = JSON.parse(
  fs.readFileSync(path.join(rootDir, "data/tranh.json"), "utf8"),
);

const ART_SIZE = {
  w: artwork.image.crop.width,
  h: artwork.image.crop.height,
};
const TILE_SIZE = 512;
const EPS = 1e-6;

function assertNear(actual, want, label = "") {
  assert.ok(
    Math.abs(actual - want) <= EPS,
    `${label}: nhận ${actual}, mong ${want} (lệch ${Math.abs(actual - want)})`,
  );
}

function assertViewNear(actual, want, label = "") {
  for (const key of ["x", "y", "scale", "w", "h"]) {
    assertNear(actual[key], want[key], `${label}.${key}`);
  }
}

// ---- Luật nghiệp vụ theo docs/brief.md ----

test("Chỉ dùng tranh đã thuộc phạm vi công cộng", () => {
  // Hợp lệ: CC0 1.0 và Public Domain Mark 1.0
  assert.deepEqual(checkArtwork(artwork), []);
  const pdm = structuredClone(artwork);
  pdm.rights = "https://creativecommons.org/publicdomain/mark/1.0/";
  assert.deepEqual(checkArtwork(pdm), []);

  // Vi phạm: CC-BY, thiếu rights, hoặc địa chỉ giả mạo
  for (const badRights of [
    "https://creativecommons.org/licenses/by/4.0/",
    "",
    undefined,
    "https://vidu.test/creativecommons.org/publicdomain/zero/1.0/",
  ]) {
    const bad = structuredClone(artwork);
    if (badRights === undefined) delete bad.rights;
    else bad.rights = badRights;
    assert.ok(
      checkArtwork(bad).includes("RIGHTS"),
      `Phải báo lỗi RIGHTS với rights=${String(badRights)}`,
    );
  }
});

test("Luôn ghi tác giả, năm, nơi lưu giữ", () => {
  assert.deepEqual(checkArtwork(artwork), []);

  for (const field of ["title", "artist", "year", "holder", "accession", "sourceUrl"]) {
    const missing = structuredClone(artwork);
    delete missing[field];
    assert.ok(
      checkArtwork(missing).includes("CREDIT"),
      `Thiếu ${field} phải báo CREDIT`,
    );

    const blank = structuredClone(artwork);
    blank[field] = "   ";
    assert.ok(
      checkArtwork(blank).includes("CREDIT"),
      `${field} chỉ có khoảng trắng phải báo CREDIT`,
    );
  }
});

test("Ảnh lớn không được chặn màn hình đầu", () => {
  const levels = pyramid(ART_SIZE, TILE_SIZE);
  const coarsest = levels.at(-1);
  // Mức thô nhất phải gói trọn trong đúng 1 ô nhỏ <= 512px để màn đầu mở ngay
  assert.equal(coarsest.cols, 1);
  assert.equal(coarsest.rows, 1);
  assert.ok(coarsest.w <= TILE_SIZE && coarsest.h <= TILE_SIZE);

  const base = [tileAt(ART_SIZE, TILE_SIZE, levels, levels.length - 1, 0, 0)];
  assert.equal(base[0].url, "full/472,347/0/default.jpg");

  // Kế hoạch cache luôn tải mức thô (base) trước tiên và không bao giờ cắt bỏ base ngay cả khi ngân sách chật
  const hiResWanted = wantedTiles(
    ART_SIZE,
    TILE_SIZE,
    levels,
    0,
    { x: ART_SIZE.w / 2, y: ART_SIZE.h / 2, scale: 0.5, w: 1360, h: 690 },
    { x: ART_SIZE.w / 2, y: ART_SIZE.h / 2 },
  );
  const tightBudget = base[0].bytes + 1024;
  const plan = planCache([], base, hiResWanted, tightBudget);
  assert.equal(plan.load[0], base[0].url);
  assert.equal(plan.load.length, 1, "Vi phạm ngân sách: không được tải thêm ô lớn quá ngân sách");
  assert.ok(plan.bytes <= tightBudget);
});

// ---- Kiểm tra toàn bộ nhóm đáp án trong docs/design/expected.json ----

test("expected.json: pyramid", () => {
  for (const tc of expected.pyramid) {
    assert.deepEqual(pyramid(tc.size, tc.tile), tc.levels);
  }
});

test("expected.json: pickLevel", () => {
  const levels = pyramid(ART_SIZE, TILE_SIZE);
  for (const tc of expected.pickLevel) {
    assert.equal(
      pickLevel(levels, tc.scale, tc.dpr),
      tc.level,
      `scale=${tc.scale}, dpr=${tc.dpr}`,
    );
  }
});

test("expected.json: allTiles (tileAt)", () => {
  const levels = pyramid(ART_SIZE, TILE_SIZE);
  const urls = [];
  for (let l = 0; l < levels.length; l++) {
    for (let r = 0; r < levels[l].rows; r++) {
      for (let c = 0; c < levels[l].cols; c++) {
        urls.push(tileAt(ART_SIZE, TILE_SIZE, levels, l, c, r).url);
      }
    }
  }
  urls.sort();
  assert.deepEqual(urls, expected.allTiles);
});

test("expected.json: wantedTiles", () => {
  const levels = pyramid(ART_SIZE, TILE_SIZE);
  for (let i = 0; i < expected.wantedTiles.length; i++) {
    const tc = expected.wantedTiles[i];
    const got = wantedTiles(ART_SIZE, TILE_SIZE, levels, tc.level, tc.view, tc.light);
    assert.deepEqual(
      got.map((t) => t.url),
      tc.urls,
      `wantedTiles[${i}] urls`,
    );
    const totalBytes = got.reduce((sum, t) => sum + t.bytes, 0);
    assert.equal(totalBytes, tc.bytes, `wantedTiles[${i}] bytes`);
  }
});

test("expected.json: planCache", () => {
  const levels = pyramid(ART_SIZE, TILE_SIZE);
  const last = levels.length - 1;
  const base = [];
  for (let r = 0; r < levels[last].rows; r++) {
    for (let c = 0; c < levels[last].cols; c++) {
      base.push(tileAt(ART_SIZE, TILE_SIZE, levels, last, c, r));
    }
  }
  for (let i = 0; i < expected.planCache.length; i++) {
    const tc = expected.planCache[i];
    const wanted = wantedTiles(ART_SIZE, TILE_SIZE, levels, tc.level, tc.view, tc.light);
    const got = planCache(tc.cached, base, wanted, tc.budget);
    assert.deepEqual(got, tc.plan, `planCache[${i}]`);
  }
});

test("expected.json: fitScale", () => {
  for (let i = 0; i < expected.fitScale.length; i++) {
    const tc = expected.fitScale[i];
    assertNear(fitScale(ART_SIZE, tc.area, tc.margin), tc.scale, `fitScale[${i}]`);
  }
});

test("clampView căn giữa khi tranh nhỏ hơn khung và kẹp mép khi tranh lớn hơn khung", () => {
  const centered = clampView(
    { x: 100, y: 200, scale: 0.2, w: 1360, h: 690 },
    ART_SIZE,
    40,
  );
  assertNear(centered.x, ART_SIZE.w / 2, "centered.x");
  assertNear(centered.y, ART_SIZE.h / 2, "centered.y");

  const clamped = clampView(
    { x: -500, y: 9999, scale: 1.5, w: 820, h: 780 },
    ART_SIZE,
    40,
  );
  assertNear(clamped.x, (820 / 2 - 40) / 1.5, "clamped.x");
  assertNear(clamped.y, ART_SIZE.h - (780 / 2 - 40) / 1.5, "clamped.y");
});

test("expected.json: zoomAt", () => {
  for (let i = 0; i < expected.zoomAt.length; i++) {
    const tc = expected.zoomAt[i];
    const got = zoomAt(
      tc.view,
      ART_SIZE,
      tc.k,
      tc.sx,
      tc.sy,
      tc.min,
      tc.max,
      tc.margin,
    );
    assertViewNear(got, tc.result, `zoomAt[${i}]`);
  }
});

test("expected.json: follow", () => {
  for (let i = 0; i < expected.follow.length; i++) {
    const tc = expected.follow[i];
    const got = follow(tc.view, ART_SIZE, tc.sx, tc.sy, tc.dt, tc.margin);
    assertViewNear(got, tc.result, `follow[${i}]`);
  }
});

test("expected.json: watcher", () => {
  for (let k = 0; k < expected.watcher.length; k++) {
    const trace = expected.watcher[k];
    const watcher = createWatcher(artwork.spots);
    let lastFound = [];
    for (let i = 0; i < trace.steps.length; i++) {
      const [t, x, y, s] = trace.steps[i];
      const look = watcher.step(t, x, y, s);
      const want = trace.looks[i];
      assert.equal(look.spot, want.spot, `watcher[${k}][${i}].spot`);
      assert.equal(look.depth, want.depth, `watcher[${k}][${i}].depth`);
      assert.equal(look.found.length, want.found, `watcher[${k}][${i}].found.length`);
      assert.equal(look.justFound, want.justFound, `watcher[${k}][${i}].justFound`);
      lastFound = look.found;
    }
    assert.deepEqual(lastFound, trace.found, `watcher[${k}].found`);
  }
});

test("expected.json: checkArtwork", () => {
  for (const tc of expected.checkArtwork) {
    assert.deepEqual(checkArtwork(tc.artwork), tc.faults, `checkArtwork: ${tc.name}`);
  }
});
