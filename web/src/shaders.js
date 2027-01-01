// Hai cặp shader GLSL ES 300 cho đường vẽ hai lượt:
// Lượt 1 ghép các ô IIIF thành một khung ảnh liên tục trong RenderTarget (tránh hở đường nối).
// Lượt 2 đọc RenderTarget đó để tính ánh đèn pin, độ nổi rọi xiên, khung gỗ và tường bảo tàng.

export const TILE_VS = `#version 300 es
in vec2 position;
uniform vec4 uRect; // (xLeft, yTop, xRight, yBottom) trong tọa độ NDC
out vec2 vUv;

void main() {
  vUv = position;
  float x = mix(uRect.x, uRect.z, position.x);
  float y = mix(uRect.y, uRect.w, position.y);
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

export const TILE_FS = `#version 300 es
precision highp float;
uniform sampler2D uTile;
in vec2 vUv;
out vec4 fragColor;

void main() {
  fragColor = texture(uTile, vUv);
}
`;

export const LIGHT_VS = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

export const LIGHT_FS = `#version 300 es
precision highp float;

uniform sampler2D tranh;   // RenderTarget lượt 1, đổi từ tọa độ ảnh bằng uvRT()
uniform sampler2D nho;     // Vệt nhớ chỗ đã soi (tọa độ ảnh 0..1)
uniform vec2 goc;          // Điểm ảnh ở góc trên trái của RenderTarget
uniform vec2 rong;         // Vùng ảnh nằm trong RenderTarget (điểm ảnh)
uniform vec2 dung;         // Phần RenderTarget được dùng (điểm)
uniform vec2 rt;           // Kích thước thật của RenderTarget (điểm)
uniform vec2 khung;        // Kích thước khung tường (điểm CSS)
uniform vec2 anh;          // Kích thước bức tranh sau cắt (điểm ảnh)
uniform vec2 tam;          // Điểm ảnh ở tâm khung nhìn
uniform float ti;          // Tỉ lệ scale (điểm CSS / điểm ảnh)
uniform float dpr;         // Mật độ điểm ảnh vật lý
uniform float bk;          // Bán kính đèn pin (điểm CSS)
uniform float xien;        // 1.0 khi bật rọi xiên, 0.0 khi rọi thẳng
uniform vec2 xienDir;      // Vector hướng chiếu của đèn xiên (đơn vị)
uniform float phong;       // Mức sáng đèn phòng 0..1
uniform float sang;        // Độ sáng tổng (hiệu ứng bật đèn + bù khi phóng to)
uniform vec2 den;          // Vị trí tâm đèn (điểm CSS)

out vec4 ra;

float h1(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float on(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x),
    mix(h1(i + vec2(0.0, 1.0)), h1(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float vua(vec2 p) {
  return on(p * 0.011) * 0.5 + on(p * 0.05) * 0.3 + on(p * 0.21) * 0.2;
}

vec3 tl(vec3 c) {
  return pow(c, vec3(2.2));
}

// Tọa độ ảnh -> UV của RenderTarget (trục Y hướng lên).
vec2 uvRT(vec2 q) {
  vec2 p = (q - goc) / rong;
  return vec2(p.x, 1.0 - p.y) * dung / rt;
}

// Đọc độ sáng từ RenderTarget lượt 1 và kẹp trong phạm vi bức tranh để mép khung không bị lóa giả.
float cao(vec2 su, vec2 uvLo, vec2 uvHi) {
  return dot(texture(tranh, clamp(su, uvLo, uvHi)).rgb, vec3(0.3, 0.59, 0.11));
}

void main() {
  vec2 res = khung * dpr;
  vec2 m = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / dpr;       // Tọa độ màn (CSS)
  vec2 q = tam + (m - khung * 0.5) / ti;                             // Tọa độ ảnh

  vec2 su = uvRT(q);                                                 // UV trên RenderTarget

  vec2 dl = (m - den) / bk;
  float d = length(dl);
  if (xien > 0.5) {
    // Quầng đèn kéo dài dọc theo hướng chiếu ngược với xienDir.
    vec2 axis = -normalize(xienDir);
    vec2 perp = vec2(-axis.y, axis.x);
    vec2 e = vec2(dot(dl, axis), dot(dl, perp));
    d = length(vec2(max(e.x, 0.0) * 0.55 + max(-e.x, 0.0) * 1.1, e.y));
  }

  float I = (exp(-pow(d, 2.8) * 1.25) * 1.15 + 0.055 * exp(-d * 1.1)) * sang;
  vec2 o = max(-q, q - anh);
  float ngoai = max(o.x, o.y);

  vec3 alb;
  float bong = 1.0;
  float lo = 0.0;
  float bp = 1.0;
  vec3 L = normalize(vec3((den - m) / bk, 0.85));

  if (ngoai < 0.0) {
    // Tính vùng UV của bức tranh trên RenderTarget để lấy vi phân bề mặt mượt qua ranh giới các ô.
    vec2 stepUv = 1.0 / rt;
    vec2 uvLo = uvRT(vec2(0.0, anh.y)) + stepUv * 0.5;
    vec2 uvHi = uvRT(vec2(anh.x, 0.0)) - stepUv * 0.5;

    alb = tl(texture(tranh, clamp(su, uvLo, uvHi)).rgb);
    // Trục Y của RenderTarget hướng lên trên, ngược với trục Y của ảnh, nên đổi dấu khi lấy đạo hàm theo Y.
    vec2 g = vec2(
      cao(su + vec2(stepUv.x, 0.0), uvLo, uvHi) - cao(su - vec2(stepUv.x, 0.0), uvLo, uvHi),
      cao(su - vec2(0.0, stepUv.y), uvLo, uvHi) - cao(su + vec2(0.0, stepUv.y), uvLo, uvHi)
    );

    if (xien > 0.5) {
      vec3 n = normalize(vec3(-g * 3.2, 1.0));
      vec3 X = normalize(vec3(normalize(xienDir) * 0.993, 0.42));
      bong = clamp(dot(n, X) / X.z, 0.0, 3.0);
      bong = mix(1.0, bong, 0.85);
      alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.59, 0.11))), 0.35);
    } else {
      vec3 n = normalize(vec3(-g * 0.9, 1.0));
      bong = clamp(dot(n, L) / L.z, 0.55, 1.6);
      lo = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 90.0) * 0.012;
    }

    lo *= step(d, 2.0);
    float mep = min(min(q.x, q.y), min(anh.x - q.x, anh.y - q.y));
    bong *= mix(0.45, 1.0, smoothstep(0.0, 26.0, mep));
  } else if (ngoai < 96.0) {
    // Khung gỗ sẫm chạm nổi quanh tranh.
    float k = ngoai / 96.0;
    vec2 ph = o.x > o.y ? vec2(sign(q.x), 0.0) : vec2(0.0, sign(q.y));
    float doc = k < 0.14 ? -1.2 : k < 0.3 ? 0.9 : k < 0.74 ? -0.35 : k < 0.86 ? 1.1 : -0.5;
    vec3 n = normalize(vec3(ph * doc, 1.0));
    alb = mix(
      vec3(0.20, 0.115, 0.045),
      vec3(0.40, 0.27, 0.11),
      smoothstep(0.1, 0.3, k) - smoothstep(0.7, 0.86, k) * 0.4
    ) * (0.82 + 0.3 * on(q * 0.07));
    bong = max(dot(n, L), 0.06) * 1.2;
    bp = 0.25 + 1.25 * max(dot(n, normalize(vec3(-0.35, -0.8, 0.75))), 0.0);
    lo = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 24.0) * 0.10;
  } else {
    // Tường vữa bảo tàng nhận bóng đổ của khung tranh.
    float v = vua(q);
    alb = vec3(0.115, 0.088, 0.066) * (0.72 + 0.5 * v);
    vec2 s = q - normalize(q - (tam + (den - khung * 0.5) / ti) + 1e-3) * 70.0;
    vec2 so = max(-s - 96.0, s - anh - 96.0);
    bong = mix(0.22, 1.0, smoothstep(-40.0, 90.0, max(so.x, so.y)));
    vec2 sp = max(-q - 96.0, q - anh - vec2(96.0, 150.0));
    bp = mix(0.45, 1.0, smoothstep(-30.0, 70.0, max(sp.x, sp.y)));
  }

  float vet = ngoai < 0.0 ? texture(nho, q / anh).r : 0.0;
  vec3 am = vec3(1.0, 0.90, 0.74);
  vec3 c = alb * bong * am * I * 1.9 + lo * am * I;
  // Chỗ đã soi giữ lại một vệt xanh dịu rất mờ như mắt quen dần với bóng tối.
  c += alb * mix(bong, 1.0, 0.6) * (vet * 0.05 + 0.0035) * vec3(0.72, 0.82, 1.0);
  c = mix(c, alb * bp * mix(1.0, bong, xien * step(ngoai, 0.0)) * vec3(1.0, 0.97, 0.92) * 0.95 + c * 0.12, phong);
  c = c * (1.0 + c * 0.16) / (1.0 + c * 0.55); // Nén sáng nhẹ để vùng rọi gần không bị cháy trắng
  c = pow(c, vec3(1.0 / 2.2));
  ra = vec4(c + (h1(gl_FragCoord.xy) - 0.5) / 190.0, 1.0);
}
`;
