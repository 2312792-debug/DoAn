import { getAuthHeaders, clearAuthCache } from "./contract";
import { loadSelection, serializeSelection } from "./signatureRegion";
import { loadInfo } from "./signatureInfo";

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:4000";

/**
 * POST multipart co xac thuc vi (ISSUER_ROLE): backend chi nhan khi header chu ky MetaMask hop le.
 * Neu bi 401 (phien het han / dong ho lech) thi xoa cache, ky lai dung 1 lan roi thu lai.
 */
async function postAuthed(path, formData) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = await getAuthHeaders();
    const res = await fetch(`${BACKEND_URL}${path}`, { method: "POST", body: formData, headers });
    if (res.status === 401 && attempt === 0) {
      clearAuthCache();
      continue;
    }
    return res;
  }
}

/**
 * Goi backend (giu kin JWT cua Pinata) de MA HOA (AES-256-GCM, xem backend/crypto.js)
 * roi tai file PDF len IPFS. Can truyen dung diplomaId vi khoa ma hoa duoc suy ra tu
 * chinh diplomaId - sai diplomaId se khong giai ma lai duoc ve sau.
 * Khong bao gio goi thang Pinata tu frontend de tranh lo API key.
 */
export async function uploadPdfToIpfs(file, diplomaId) {
  if (!diplomaId) {
    throw new Error("Thieu diplomaId khi tai file (can de ma hoa dung khoa).");
  }
  const formData = new FormData();
  formData.append("file", file);
  formData.append("diplomaId", diplomaId);

  const res = await postAuthed("/api/upload", formData);

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Tai file len IPFS that bai.");
  }

  const data = await res.json();
  return { cid: data.cid };
}

function base64ToPdfFile(base64, fileName) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], fileName, { type: "application/pdf", lastModified: Date.now() });
}

/**
 * Ky so X.509 / PKCS#7 nhung vao PDF o backend (mo bang Foxit/Adobe Reader hien
 * Signature Properties), roi tinh SHA-256 + ma hoa AES + day len IPFS.
 * Tra ve { cid, fileHash, signedFile }.
 */
export async function signAndUploadPdfToIpfs(file, diplomaId, selection = loadSelection()) {
  if (!diplomaId) {
    throw new Error("Thieu diplomaId khi ky so va tai file.");
  }
  const formData = new FormData();
  formData.append("file", file);
  formData.append("diplomaId", diplomaId);
  formData.append("signaturePosition", serializeSelection(selection));
  for (const [k, v] of Object.entries(loadInfo())) formData.append(k, v); // signerName, reason, location, contactInfo

  const res = await postAuthed("/api/sign-and-upload", formData);

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Ky so hoac tai file len IPFS that bai.");
  }

  const data = await res.json();
  return {
    cid: data.cid,
    fileHash: data.fileHash,
    signedFile: base64ToPdfFile(data.signedPdfBase64, file.name),
    signature: data.signature, // { page, rect } nơi đặt vùng bấm chữ ký
  };
}

/** Kiem tra chu ky so X.509 / PKCS#7 nhung ben trong file PDF (neu backend dang chay). */
export async function verifyPdfEmbeddedSignature(file) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`${BACKEND_URL}/api/verify-pdf-signature`, {
      method: "POST",
      body: formData,
      signal: ctl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export function schoolCertDownloadUrl() {
  return `${BACKEND_URL}/api/pdf-cert`;
}

/** Cho nguoi dung tai 1 File ve may (dung de tai ban PDF da ky so de phat cho sinh vien). */
export function downloadFile(file, downloadName) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = downloadName || file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
