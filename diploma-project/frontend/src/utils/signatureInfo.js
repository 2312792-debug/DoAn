// Chi "Ly do ky" (Reason) la thong tin thay doi theo tung van bang (cap moi / cap lai / ban sao). De trong = mac dinh cua backend.
// Ten, noi ky, lien he la co dinh: doi bang bien moi truong PDF_SIGN_* tren backend (khong nhan tu giao dien). Luu theo trinh duyet.
export const INFO_FIELDS = [
  { key: "reason", label: "Lý do ký (tuỳ chọn)", placeholder: "Xác thực văn bằng điện tử chính thức - DLU" },
];
const KEY = "diploma.signatureInfo.v1";
const MAX = 120;

export function cleanInfo(raw) {
  const out = {};
  for (const { key } of INFO_FIELDS) {
    const v = raw && typeof raw[key] === "string" ? raw[key].replace(/[\u0000-\u001f]/g, " ").trim().slice(0, MAX) : "";
    if (v) out[key] = v;
  }
  return out;
}
export function loadInfo() {
  try {
    return cleanInfo(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return {};
  }
}
export function saveInfo(info) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cleanInfo(info)));
  } catch {
    /* trình duyệt chặn storage: bỏ qua */
  }
}
