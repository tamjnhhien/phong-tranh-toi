import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const buildScript = path.join(rootDir, "core/build.mjs");
const expected = JSON.parse(
  fs.readFileSync(path.join(rootDir, "docs/design/expected.json"), "utf8"),
);

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

test("build.mjs dừng với mã lỗi khác 0 khi checkArtwork phát hiện vi phạm", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ptt-bad-"));
  const dataDir = path.join(tmp, "data");
  const outDir = path.join(tmp, "dist");
  fs.mkdirSync(dataDir, { recursive: true });
  const bad = JSON.parse(fs.readFileSync(path.join(rootDir, "data/tranh.json"), "utf8"));
  bad.rights = "https://creativecommons.org/licenses/by/4.0/";
  bad.artist = " ";
  fs.writeFileSync(path.join(dataDir, "tranh.json"), JSON.stringify(bad));
  fs.copyFileSync(path.join(rootDir, "data/nguon.jpg"), path.join(dataDir, "nguon.jpg"));

  let failed = false;
  let stderr = "";
  try {
    execFileSync(process.execPath, [buildScript, "--data", dataDir, "--out", outDir], {
      cwd: rootDir,
      stdio: "pipe",
      encoding: "utf8",
    });
  } catch (err) {
    failed = err.status !== 0;
    stderr = String(err.stderr || "");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  assert.ok(failed, "build.mjs phải dừng với mã lỗi khi dữ liệu tranh vi phạm luật");
  assert.match(stderr, /RIGHTS/, "stderr phải nêu rõ lỗi RIGHTS");
  assert.match(stderr, /CREDIT/, "stderr phải nêu rõ lỗi CREDIT");
});

test("build.mjs cắt đủ 65 ô IIIF khớp allTiles, sinh manifest.json và xuất dist/core.js", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ptt-ok-"));
  const outDir = path.join(tmp, "dist");
  try {
    execFileSync(process.execPath, [buildScript, "--out", outDir], {
      cwd: rootDir,
      stdio: "pipe",
    });

    // 1. So danh sách file ô ảnh thật với expected.json allTiles
    const tileRoot = path.join(outDir, "tranh/nhung-nguoi-gat-lua");
    const actualTiles = walkFiles(tileRoot)
      .filter((f) => f.endsWith("/default.jpg"))
      .sort();
    assert.deepEqual(actualTiles, expected.allTiles);

    // 2. Kiểm tra manifest.json theo IIIF Presentation 3
    const manifest = JSON.parse(
      fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"),
    );
    assert.equal(manifest.type, "Manifest");
    assert.equal(
      manifest.rights,
      "https://creativecommons.org/publicdomain/zero/1.0/",
    );
    assert.ok(manifest.requiredStatement, "manifest phải có requiredStatement");
    const info = JSON.parse(fs.readFileSync(path.join(tileRoot, "info.json"), "utf8"));
    const service = manifest.items[0].items[0].items[0].body.service[0];
    for (const id of [manifest.id, manifest.items[0].id, info.id]) assert.match(id, /^https:\/\//);
    assert.equal(service.id, info.id);
    for (const s of info.sizes) assert.ok(actualTiles.includes(`full/${s.width},${s.height}/0/default.jpg`));
    const canvas = manifest.items?.[0];
    assert.equal(canvas.type, "Canvas");
    assert.equal(canvas.width, 3772);
    assert.equal(canvas.height, 2776);
    const comments = canvas.annotations?.[0]?.items ?? [];
    assert.equal(comments.length, 11);
    for (const ann of comments) {
      assert.equal(ann.motivation, "commenting");
      assert.match(ann.target, /#xywh=\d+,\d+,\d+,\d+$/);
    }

    // 3. Kiểm tra dist/core.js xuất đúng 11 hàm theo contract/core.d.ts
    const coreMod = await import(pathToFileURL(path.join(outDir, "core.js")).href);
    const requiredExports = [
      "pyramid",
      "pickLevel",
      "tileAt",
      "wantedTiles",
      "planCache",
      "fitScale",
      "clampView",
      "zoomAt",
      "follow",
      "createWatcher",
      "checkArtwork",
    ];
    for (const name of requiredExports) {
      assert.equal(typeof coreMod[name], "function", `Thiếu hàm xuất ${name} trong core.js`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
