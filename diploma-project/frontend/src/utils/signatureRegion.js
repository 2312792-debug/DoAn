// Vung bam cua chu ky so tren trang PDF (toa do theo ti le 0..1 cua trang HIEN THI, goc tren-trai).
// Backend (pdfSigner.js: parseSignaturePosition) nhan dung cac truong page/x/y/w/h nay.
export const MIN_W = 0.05;
export const MIN_H = 0.03;

export const SIGNATURE_PRESETS = {
  right: { x: 0.5, y: 0.62, w: 0.42, h: 0.28, label: "Góc dưới bên phải" },
  center: { x: 0.29, y: 0.62, w: 0.42, h: 0.28, label: "Giữa phía dưới" },
  left: { x: 0.08, y: 0.62, w: 0.42, h: 0.28, label: "Góc dưới bên trái" },
};
export const DEFAULT_SELECTION = { page: "last", preset: "right", ...pick(SIGNATURE_PRESETS.right) };
const STORAGE_KEY = "diploma.signatureRegion.v2";

function pick({ x, y, w, h }) {
  return { x, y, w, h };
}
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const round4 = (n) => Math.round(n * 10000) / 10000;

/** Hai diem keo chuot (ti le 0..1) -> vung hinh chu nhat; null neu qua nho (tranh click nham). */
export function regionFromDrag(a, b) {
  const x1 = clamp01(a.x), y1 = clamp01(a.y), x2 = clamp01(b.x), y2 = clamp01(b.y);
  const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  if (r.w < MIN_W || r.h < MIN_H) return null;
  return { x: round4(r.x), y: round4(r.y), w: round4(r.w), h: round4(r.h) };
}

/** Kiem tra 1 lua chon (vd doc tu localStorage): hop le thi tra ve ban sach, sai thi null. */
export function normalizeSelection(s) {
  if (!s || typeof s !== "object") return null;
  const { x, y, w, h } = s;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  if (x < 0 || y < 0 || w < MIN_W || h < MIN_H || x + w > 1.0001 || y + h > 1.0001) return null;
  const page = s.page === "first" ? "first" : "last";
  const preset = s.preset && SIGNATURE_PRESETS[s.preset] ? s.preset : null;
  return { page, preset, x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}

/** Chuoi JSON gui cho backend (truong signaturePosition). */
export function serializeSelection(s) {
  const n = normalizeSelection(s) || DEFAULT_SELECTION;
  return JSON.stringify({ page: n.page, x: n.x, y: n.y, w: n.w, h: n.h });
}

export function describeSelection(s) {
  const n = normalizeSelection(s) || DEFAULT_SELECTION;
  const where = n.page === "first" ? "trang đầu" : "trang cuối";
  if (n.preset) return `${SIGNATURE_PRESETS[n.preset].label} (${where})`;
  const pct = (v) => Math.round(v * 100);
  return `Vùng tự chọn ${pct(n.w)}% × ${pct(n.h)}% tại (${pct(n.x)}%, ${pct(n.y)}%) (${where})`;
}

export function loadSelection() {
  try {
    return normalizeSelection(JSON.parse(localStorage.getItem(STORAGE_KEY))) || { ...DEFAULT_SELECTION };
  } catch {
    return { ...DEFAULT_SELECTION };
  }
}
export function saveSelection(s) {
  try {
    const n = normalizeSelection(s);
    if (n) localStorage.setItem(STORAGE_KEY, JSON.stringify(n));
  } catch {
    /* trình duyệt chặn storage: bỏ qua */
  }
}
