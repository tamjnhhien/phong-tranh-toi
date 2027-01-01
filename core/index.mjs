// Lõi thuần JavaScript của Phòng Tranh Tối theo contract/core.d.ts.
// Không chạm DOM, WebGL, mạng hay đồng hồ để chạy được cả trong trình duyệt lẫn build.mjs.

const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), hi);

const ALLOWED_RIGHTS = new Set([
  "https://creativecommons.org/publicdomain/zero/1.0/",
  "https://creativecommons.org/publicdomain/mark/1.0/",
]);

const REQUIRED_CREDITS = [
  "title",
  "artist",
  "year",
  "holder",
  "accession",
  "sourceUrl",
];

/** Sinh kim tự tháp các mức ô ảnh IIIF (factor 1, 2, 4…) tới mức gói gọn trong một ô. */
export function pyramid(size, tile) {
  const levels = [];
  for (let factor = 1; ; factor *= 2) {
    const w = Math.ceil(size.w / factor);
    const h = Math.ceil(size.h / factor);
    levels.push({
      factor,
      w,
      h,
      cols: Math.ceil(w / tile),
      rows: Math.ceil(h / tile),
    });
    if (w <= tile && h <= tile) return levels;
  }
}

/** Chọn mức thô nhất vẫn không mờ so với mật độ điểm vật lý của màn hình. */
export function pickLevel(levels, scale, dpr) {
  let picked = 0;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i].factor * scale * dpr <= 1) picked = i;
  }
  return picked;
}

/** Tính đường dẫn IIIF Image API 3 và dung lượng GPU (RGBA 4 byte/điểm ảnh) cho một ô. */
export function tileAt(size, tile, levels, level, col, row) {
  const factor = levels[level].factor;
  const span = tile * factor;
  const x = col * span;
  const y = row * span;
  const w = Math.min(span, size.w - x);
  const h = Math.min(span, size.h - y);
  const outW = Math.ceil(w / factor);
  const outH = Math.ceil(h / factor);
  // Chuẩn IIIF3 dùng "full" thay cho tọa độ khi ô bao trọn bức tranh, khớp đúng tên file sharp xuất ra.
  const region = w === size.w && h === size.h ? "full" : `${x},${y},${w},${h}`;
  return {
    level,
    col,
    row,
    bytes: outW * outH * 4,
    url: `${region}/${outW},${outH}/0/default.jpg`,
  };
}

/** Liệt kê các ô giao với khung nhìn, ưu tiên ô có tâm gần đèn nhất để chỗ đang rọi nét trước. */
export function wantedTiles(size, tile, levels, level, view, light) {
  const factor = levels[level].factor;
  const span = tile * factor;
  const halfW = view.w / 2 / view.scale;
  const halfH = view.h / 2 / view.scale;
  const minX = view.x - halfW;
  const maxX = view.x + halfW;
  const minY = view.y - halfH;
  const maxY = view.y + halfH;

  const hits = [];
  for (let row = 0; row < levels[level].rows; row++) {
    for (let col = 0; col < levels[level].cols; col++) {
      const x0 = col * span;
      const y0 = row * span;
      const x1 = Math.min(x0 + span, size.w);
      const y1 = Math.min(y0 + span, size.h);
      if (x1 > minX && x0 < maxX && y1 > minY && y0 < maxY) {
        const dx = (x0 + x1) / 2 - light.x;
        const dy = (y0 + y1) / 2 - light.y;
        hits.push({ dist2: dx * dx + dy * dy, row, col });
      }
    }
  }

  hits.sort((a, b) => a.dist2 - b.dist2 || a.row - b.row || a.col - b.col);
  return hits.map(({ col, row }) => tileAt(size, tile, levels, level, col, row));
}

/**
 * Lập kế hoạch tải/xóa texture giữ bộ nhớ GPU trong ngân sách.
 * Luôn giữ nhóm base (mức thô nhất) để tranh không bao giờ lộ khoảng đen khi đổi mức phóng.
 */
export function planCache(cached, base, wanted, budget) {
  const have = new Set(cached.map((c) => c.url));
  const keep = new Set([...base, ...wanted].map((t) => t.url));

  const pending = [];
  const combined = [...base, ...wanted];
  for (let i = 0; i < combined.length; i++) {
    const t = combined[i];
    if (!have.has(t.url)) {
      have.add(t.url);
      pending.push({ url: t.url, bytes: t.bytes, isBase: i < base.length });
    }
  }

  let total =
    cached.reduce((sum, c) => sum + c.bytes, 0) +
    pending.reduce((sum, t) => sum + t.bytes, 0);

  const drop = [];
  const evictable = cached
    .filter((c) => !keep.has(c.url))
    .sort((a, b) => a.used - b.used || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));

  for (const item of evictable) {
    if (total <= budget) break;
    drop.push(item.url);
    total -= item.bytes;
  }

  // Nếu bỏ hết ô thừa vẫn vượt ngân sách thì bớt các ô xa đèn ở cuối danh sách tải, không bỏ base.
  while (total > budget && pending.length > 0 && !pending.at(-1).isBase) {
    total -= pending.pop().bytes;
  }

  return {
    load: pending.map((t) => t.url),
    drop,
    bytes: total,
  };
}

/** Tính tỉ lệ thu phóng để trọn bức tranh nằm gọn trong khung, chừa lề margin mỗi bên. */
export function fitScale(image, area, margin) {
  return Math.min((area.w - 2 * margin) / image.w, (area.h - 2 * margin) / image.h);
}

/** Giữ khung nhìn không trôi tuột khỏi bức tranh; tranh nhỏ hơn khung thì căn giữa. */
export function clampView(view, image, margin) {
  const out = { ...view };
  for (const [axis, dim, imgSpan] of [
    ["x", "w", image.w],
    ["y", "h", image.h],
  ]) {
    if (imgSpan * view.scale + 2 * margin <= view[dim]) {
      out[axis] = imgSpan / 2;
    } else {
      const limit = (view[dim] / 2 - margin) / view.scale;
      out[axis] = clamp(view[axis], limit, imgSpan - limit);
    }
  }
  return out;
}

/** Phóng/thu tại vị trí con trỏ (sx, sy) sao cho điểm ảnh dưới tay không bị giật lệch. */
export function zoomAt(view, image, k, sx, sy, min, max, margin) {
  const scale = clamp(view.scale * k, min, max);
  const imgX = view.x + (sx - view.w / 2) / view.scale;
  const imgY = view.y + (sy - view.h / 2) / view.scale;
  return clampView(
    {
      ...view,
      scale,
      x: imgX - (sx - view.w / 2) / scale,
      y: imgY - (sy - view.h / 2) / scale,
    },
    image,
    margin,
  );
}

/** Trôi khung nhìn theo phản hồi bậc hai khi đèn tiến vào dải 20% sát mép khung. */
export function follow(view, image, sx, sy, dt, margin) {
  const out = { ...view };
  for (const [axis, dim, pos] of [
    ["x", "w", sx],
    ["y", "h", sy],
  ]) {
    const edge = 0.2 * view[dim];
    const uStart = clamp((edge - pos) / edge, 0, 1);
    const uEnd = clamp((pos - (view[dim] - edge)) / edge, 0, 1);
    out[axis] += ((uEnd * uEnd - uStart * uStart) * 900 * dt) / view.scale;
  }
  return clampView(out, image, margin);
}

/**
 * Theo dõi điểm đèn đang rọi để bật lời kể hai tầng (GLIMPSE / SEEN) và ghi nhận điểm đã thấy.
 * Giữ trễ thoát ở 1.25 × r để lời kể không nhấp nháy khi tay rung quanh viền điểm.
 */
export function createWatcher(spots) {
  let current = null;
  let seenSince = null;
  const found = [];

  return {
    step(t, x, y, scale) {
      const dist = (s) => Math.hypot(x - s.x, y - s.y);

      if (!(current && dist(current) <= 1.25 * current.r)) {
        let next = null;
        for (const s of spots) {
          if (dist(s) <= s.r && (!next || s.r < next.r)) {
            next = s;
          }
        }
        if (next !== current) seenSince = null;
        current = next;
      }

      const depth = !current ? "NONE" : scale < current.near ? "GLIMPSE" : "SEEN";
      let justFound = null;

      if (depth !== "SEEN") {
        seenSince = null;
      } else {
        if (seenSince === null) seenSince = t;
        if (t - seenSince >= 500 && !found.includes(current.id)) {
          found.push(current.id);
          justFound = current.id;
        }
      }

      return {
        spot: current ? current.id : null,
        depth,
        found: [...found],
        justFound,
      };
    },
  };
}

/** Kiểm tra dữ liệu tác phẩm theo luật bảo tàng; build.mjs gọi trước khi cắt ảnh. */
export function checkArtwork(artwork) {
  const faults = [];
  const data = artwork && typeof artwork === "object" ? artwork : {};
  const spots = Array.isArray(data.spots) ? data.spots : [];
  const crop = data.image?.crop ?? { width: 0, height: 0 };

  if (!ALLOWED_RIGHTS.has(data.rights)) {
    faults.push("RIGHTS");
  }

  if (REQUIRED_CREDITS.some((k) => !String(data[k] ?? "").trim())) {
    faults.push("CREDIT");
  }

  const seenIds = new Set();
  let badSpotId = false;
  for (const s of spots) {
    const id = String(s?.id ?? "").trim();
    if (!id || seenIds.has(id)) {
      badSpotId = true;
      break;
    }
    seenIds.add(id);
  }
  if (badSpotId) {
    faults.push("SPOT_ID");
  }

  if (
    spots.some(
      (s) =>
        typeof s?.x !== "number" ||
        typeof s?.y !== "number" ||
        s.x < 0 ||
        s.x > crop.width ||
        s.y < 0 ||
        s.y > crop.height,
    )
  ) {
    faults.push("SPOT_OUTSIDE");
  }

  if (
    spots.some(
      (s) =>
        !String(s?.text ?? "").trim() ||
        (Number(s?.near) > 0 && !String(s?.far ?? "").trim()),
    )
  ) {
    faults.push("SPOT_TEXT");
  }

  return faults;
}
