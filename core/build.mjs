#!/usr/bin/env node
// Dựng toàn bộ gói tĩnh vào dist/: kiểm luật tranh, cắt ô IIIF3 bằng sharp, sinh manifest.json,
// xuất dist/core.js và đóng gói giao diện web/.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import esbuild from "esbuild";
import { checkArtwork, pyramid } from "./index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const TILE_SIZE = 512;
// Chuẩn IIIF đòi id là địa chỉ http(s) đầy đủ. Giao diện không dùng các id này mà dùng đường dẫn tương đối.
const SITE_URL = (process.env.SITE_URL || "https://tamjnhhien.github.io/phong-tranh-toi").replace(/\/+$/, "");

function parseArgs(argv) {
  let dataDir = path.join(rootDir, "data");
  let outDir = path.join(rootDir, "dist");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--data" && argv[i + 1]) dataDir = path.resolve(argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) outDir = path.resolve(argv[++i]);
  }
  return { dataDir, outDir };
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function buildManifest(artwork, levels) {
  const { width, height } = artwork.image.crop;
  const servicePath = `tranh/${artwork.id}`;
  const serviceId = `${SITE_URL}/${servicePath}`;
  const canvasId = `${SITE_URL}/canvas/${artwork.id}`;
  const coarse = levels.at(-1);

  const spotAnnotations = artwork.spots.map((s) => {
    const x = Math.max(0, Math.round(s.x - s.r));
    const y = Math.max(0, Math.round(s.y - s.r));
    const w = Math.min(width - x, Math.round(s.r * 2));
    const h = Math.min(height - y, Math.round(s.r * 2));
    return {
      id: `${canvasId}/annotation/${s.id}`,
      type: "Annotation",
      motivation: "commenting",
      target: `${canvasId}#xywh=${x},${y},${w},${h}`,
      body: {
        type: "TextualBody",
        language: "vi",
        format: "text/plain",
        value: s.text,
      },
      // Dữ liệu bổ sung cho lời kể hai tầng (GLIMPSE/SEEN) giữ đúng nguồn manifest.
      spot: {
        id: s.id,
        name: s.name,
        x: s.x,
        y: s.y,
        r: s.r,
        near: s.near,
        far: s.far,
        text: s.text,
      },
    };
  });

  return {
    "@context": "http://iiif.io/api/presentation/3/context.json",
    id: `${SITE_URL}/manifest.json`,
    type: "Manifest",
    label: {
      vi: [artwork.title],
      en: [artwork.originalTitle],
    },
    rights: artwork.rights,
    requiredStatement: {
      label: { vi: ["Nguồn và giấy phép"] },
      value: {
        vi: [
          `${artwork.artist}, ${artwork.title}, ${artwork.year}. ${artwork.medium}, ${artwork.heightCm} × ${artwork.widthCm} cm. ${artwork.holder}, số ${artwork.accession} (${artwork.credit}). Phạm vi công cộng (CC0).`,
        ],
      },
    },
    homepage: [
      {
        id: artwork.sourceUrl,
        type: "Text",
        label: { vi: [artwork.holder] },
      },
    ],
    metadata: [
      { label: { vi: ["Tác giả"] }, value: { vi: [artwork.artist] } },
      { label: { vi: ["Năm"] }, value: { vi: [artwork.year] } },
      { label: { vi: ["Chất liệu"] }, value: { vi: [artwork.medium] } },
      {
        label: { vi: ["Kích thước thật"] },
        value: { vi: [`${artwork.heightCm} × ${artwork.widthCm} cm`] },
      },
      { label: { vi: ["Nơi lưu giữ"] }, value: { vi: [artwork.holder] } },
      { label: { vi: ["Số hiệu"] }, value: { vi: [artwork.accession] } },
      { label: { vi: ["Nguồn tài trợ"] }, value: { vi: [artwork.credit] } },
    ],
    artwork: {
      id: artwork.id,
      title: artwork.title,
      originalTitle: artwork.originalTitle,
      artist: artwork.artist,
      year: artwork.year,
      medium: artwork.medium,
      widthCm: artwork.widthCm,
      heightCm: artwork.heightCm,
      holder: artwork.holder,
      accession: artwork.accession,
      credit: artwork.credit,
      rights: artwork.rights,
      sourceUrl: artwork.sourceUrl,
      tileSize: TILE_SIZE,
      imageService: servicePath,
      levels,
    },
    items: [
      {
        id: canvasId,
        type: "Canvas",
        width,
        height,
        label: { vi: [artwork.title] },
        items: [
          {
            id: `${canvasId}/page/1`,
            type: "AnnotationPage",
            items: [
              {
                id: `${canvasId}/painting/1`,
                type: "Annotation",
                motivation: "painting",
                target: canvasId,
                body: {
                  id: `${serviceId}/full/${coarse.w},${coarse.h}/0/default.jpg`,
                  type: "Image",
                  format: "image/jpeg",
                  width: coarse.w,
                  height: coarse.h,
                  service: [
                    {
                      id: serviceId,
                      type: "ImageService3",
                      profile: "level0",
                      width,
                      height,
                      tiles: [
                        {
                          width: TILE_SIZE,
                          scaleFactors: levels.map((l) => l.factor),
                        },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
        annotations: [
          {
            id: `${canvasId}/comments/1`,
            type: "AnnotationPage",
            items: spotAnnotations,
          },
        ],
      },
    ],
  };
}

async function main() {
  const { dataDir, outDir } = parseArgs(process.argv.slice(2));
  const artworkPath = path.join(dataDir, "tranh.json");
  const artwork = JSON.parse(fs.readFileSync(artworkPath, "utf8"));

  // Kiểm tra luật bảo tàng trước khi làm bất kỳ việc cắt ảnh hay xuất web nào.
  const faults = checkArtwork(artwork);
  if (faults.length > 0) {
    console.error(`Dừng build vì tranh.json vi phạm luật: ${faults.join(", ")}`);
    process.exit(1);
  }

  const imagePath = path.join(dataDir, artwork.image.file);
  if (!fs.existsSync(imagePath)) {
    console.error(`Không tìm thấy ảnh nguồn: ${imagePath}`);
    process.exit(1);
  }
  if (artwork.image.sha256) {
    const actualSha = sha256File(imagePath);
    if (actualSha !== artwork.image.sha256) {
      console.error(
        `Sai mã sha256 của ${artwork.image.file}: nhận ${actualSha}, mong ${artwork.image.sha256}`,
      );
      process.exit(1);
    }
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, "tranh"), { recursive: true });

  const { left, top, width, height } = artwork.image.crop;
  const tileDest = path.join(outDir, "tranh", artwork.id);

  await sharp(imagePath)
    .extract({ left, top, width, height })
    .jpeg({ quality: 82 })
    .tile({ size: TILE_SIZE, layout: "iiif3", id: `${SITE_URL}/tranh` })
    .toFile(tileDest);

  const levels = pyramid({ w: width, h: height }, TILE_SIZE);
  // level 0 không tự co ảnh, nên phải khai sẵn cỡ trọn bức nào có file.
  const infoPath = path.join(tileDest, "info.json");
  const info = JSON.parse(fs.readFileSync(infoPath, "utf8"));
  info.sizes = [{ width: levels.at(-1).w, height: levels.at(-1).h }];
  fs.writeFileSync(infoPath, JSON.stringify(info, null, 2) + "\n", "utf8");

  const manifest = buildManifest(artwork, levels);
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );

  // Xuất lõi thuần ES module ra dist/core.js, giữ nguyên đúng tên các hàm trong contract/core.d.ts.
  fs.copyFileSync(path.join(rootDir, "core/index.mjs"), path.join(outDir, "core.js"));

  // Sao chép HTML/CSS tĩnh và đóng gói ứng dụng web (giữ ./core.js là import ngoài).
  const webDir = path.join(rootDir, "web");
  if (fs.existsSync(path.join(webDir, "index.html"))) {
    fs.copyFileSync(path.join(webDir, "index.html"), path.join(outDir, "index.html"));
  }
  if (fs.existsSync(path.join(webDir, "styles.css"))) {
    fs.copyFileSync(path.join(webDir, "styles.css"), path.join(outDir, "styles.css"));
  }
  const webEntry = path.join(webDir, "src/main.js");
  if (fs.existsSync(webEntry)) {
    await esbuild.build({
      entryPoints: [webEntry],
      outfile: path.join(outDir, "app.js"),
      bundle: true,
      format: "esm",
      target: ["es2022"],
      minify: true,
      external: ["./core.js"],
    });
  }

  console.log(
    `Đã dựng xong ${artwork.id} (${width}×${height}, ${levels.length} mức ô IIIF) vào ${path.relative(rootDir, outDir) || outDir}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
