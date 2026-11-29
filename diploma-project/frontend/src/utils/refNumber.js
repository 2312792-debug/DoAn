// So hieu van bang: sinh ngau nhien + danh gia do kho doan.
// So hieu tuan tu (DHDL-2026-001234) de doan nen lam diplomaId de bi do quet khi ke tan cong biet
// ma SV/nganh/nam/loai; so hieu ngau nhien (~40 bit entropy) bien no thanh "salt" kho doan.
const REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // bo ky tu de nham (I, O, 0, 1)

export function generateRandomRefNumber(year = new Date().getFullYear(), prefix = "DHDL") {
  const buf = new Uint8Array(8);
  globalThis.crypto.getRandomValues(buf);
  let tail = "";
  for (const b of buf) tail += REF_ALPHABET[b % REF_ALPHABET.length];
  return `${prefix}-${year}-${tail}`;
}

/** "weak" neu qua ngan / phan cuoi chi gom chu so (tuan tu, de doan); "ok" neu du dai va co chu cai; null neu rong. */
export function refNumberStrength(ref) {
  const v = String(ref || "").trim().toUpperCase();
  if (!v) return null;
  const tail = v.split("-").pop();
  if (v.length < 8) return "weak";
  if (/^\d+$/.test(tail)) return "weak";
  if (tail.length < 6) return "weak";
  return "ok";
}
