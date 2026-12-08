const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const forge = require("node-forge");
const { PDFDocument } = require("pdf-lib");
const signpdf = require("@signpdf/signpdf").default;
const { pdflibAddPlaceholder } = require("@signpdf/placeholder-pdf-lib");
const { P12Signer } = require("@signpdf/signer-p12");

const DEFAULT_CERT_PATH = path.join(__dirname, "data", "school-cert.p12");
const DEFAULT_CER_PATH = path.join(__dirname, "data", "school-cert.cer");
const CERT_PASSWORD = process.env.PDF_CERT_PASSWORD || "dlu-diploma-2026";
const CERT_PATH = process.env.PDF_CERT_PATH || DEFAULT_CERT_PATH;
const CER_PATH = path.join(path.dirname(CERT_PATH), "school-cert.cer");

let _cached = null;

/** Bo dau tieng Viet + ky tu dieu khien (chuoi trong chu ky PDF/chung thu chi an toan o dang ASCII), cat do dai. */
function toAscii(value, fallback = "", max = 120) {
  const v = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return v || fallback;
}

/**
 * Gia tri mac dinh cua thong tin hien trong Signature Properties; doi bang bien moi truong (khong can sua ma):
 * PDF_SIGN_NAME, PDF_SIGN_CONTACT, PDF_SIGN_REASON, PDF_SIGN_LOCATION. Nguoi phat hanh con co the ghi de tung lan ky tren giao dien.
 */
const SIGNER_DEFAULTS = {
  name: toAscii(process.env.PDF_SIGN_NAME, "Truong Dai hoc Da Lat (DLU)"),
  contact: toAscii(process.env.PDF_SIGN_CONTACT, "daotao@dlu.edu.vn"),
  reason: toAscii(process.env.PDF_SIGN_REASON, "Xac thuc van bang dien tu chinh thuc - DLU"),
  location: toAscii(process.env.PDF_SIGN_LOCATION, "Da Lat, Lam Dong, VN"),
};

if (!process.env.PDF_CERT_PASSWORD) {
  console.warn("[pdf-cert] Dang dung mat khau .p12 MAC DINH trong ma nguon. Khi van hanh that hay dat PDF_CERT_PASSWORD rieng va thay chung thu.");
}

/**
 * Tap dau van tay (SHA-256) cua cac chung thu duoc coi la "chung thu chinh thuc cua truong":
 *  - chung thu hien tai (school-cert.p12);
 *  - cac chung thu CU da tung dung de ky: dat file .cer/.pem vao backend/data/trusted-certs/
 *    hoac liet ke dau van tay trong bien PDF_TRUSTED_FINGERPRINTS (cach nhau dau phay).
 * Nho vay khi thay chung thu, cac van bang da ky bang chung thu cu van duoc xac nhan la cua truong.
 */
function getTrustedFingerprints() {
  const set = new Set([loadOrCreateSchoolCert().fingerprint]);
  for (const f of String(process.env.PDF_TRUSTED_FINGERPRINTS || "").split(",")) {
    const v = f.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
    if (v.length === 64) set.add(v);
  }
  const dir = process.env.PDF_TRUSTED_DIR || path.join(path.dirname(CERT_PATH), "trusted-certs");
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!/\.(cer|crt|pem)$/i.test(name)) continue;
      try {
        const raw = fs.readFileSync(path.join(dir, name));
        const text = raw.toString("utf8");
        const cert = text.includes("BEGIN CERTIFICATE")
          ? forge.pki.certificateFromPem(text)
          : forge.pki.certificateFromAsn1(forge.asn1.fromDer(raw.toString("binary")));
        set.add(certFingerprintSha256(cert));
      } catch (e) {
        console.warn("[pdf-cert] Bo qua file chung thu tin cay khong doc duoc:", name, e.message);
      }
    }
  } catch {
    /* thu muc chua ton tai -> chi dung chung thu hien tai */
  }
  return set;
}

function certFingerprintSha256(cert) {
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return crypto.createHash("sha256").update(Buffer.from(der, "binary")).digest("hex");
}

function loadOrCreateSchoolCert() {
  if (_cached) return _cached;

  if (fs.existsSync(CERT_PATH)) {
    const p12Buffer = fs.readFileSync(CERT_PATH);
    const p12Asn1 = forge.asn1.fromDer(p12Buffer.toString("binary"));
    const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, CERT_PASSWORD);
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
    const cert = certBags && certBags[0] ? certBags[0].cert : null;
    if (!cert) throw new Error("Khong doc duoc chung thu X.509 trong file .p12");
    if (!fs.existsSync(CER_PATH)) {
      fs.writeFileSync(CER_PATH, forge.pki.certificateToPem(cert), "utf8");
    }
    _cached = {
      p12Buffer,
      cert,
      certPem: forge.pki.certificateToPem(cert),
      fingerprint: certFingerprintSha256(cert),
    };
    return _cached;
  }

  // Tu tao chung thu so X.509 (RSA 2048-bit) cho nha truong neu chua co.
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01" + crypto.randomBytes(6).toString("hex");
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + (Number(process.env.PDF_CERT_YEARS) > 0 ? Math.min(Number(process.env.PDF_CERT_YEARS), 30) : 5));

  const attrs = [
    { name: "commonName", value: SIGNER_DEFAULTS.name },
    { name: "organizationName", value: toAscii(process.env.PDF_CERT_ORG, "Truong Dai hoc Da Lat") },
    { shortName: "OU", value: toAscii(process.env.PDF_CERT_OU, "Phong Dao tao") },
    { name: "countryName", value: toAscii(process.env.PDF_CERT_COUNTRY, "VN").slice(0, 2).toUpperCase() },
    { name: "emailAddress", value: SIGNER_DEFAULTS.contact },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
    { name: "extKeyUsage", emailProtection: true, codeSigning: true },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], CERT_PASSWORD, {
    algorithm: "3des",
  });
  const p12Der = forge.asn1.toDer(p12Asn1).getBytes();
  const p12Buffer = Buffer.from(p12Der, "binary");
  const certPem = forge.pki.certificateToPem(cert);

  fs.mkdirSync(path.dirname(CERT_PATH), { recursive: true });
  fs.writeFileSync(CERT_PATH, p12Buffer, { mode: 0o600 });
  fs.writeFileSync(CER_PATH, certPem, "utf8");
  console.log("[pdfSigner] Da tao chung thu so X.509 moi tai", CERT_PATH);

  _cached = {
    p12Buffer,
    cert,
    certPem,
    fingerprint: certFingerprintSha256(cert),
  };
  return _cached;
}

/**
 * Ky so PDF chuan PKCS#7 / X.509 (/adbe.pkcs7.detached) voi vung ky trong suot
 * dat ngay tai khu vuc con dau / chu ky goc phai duoi trang cuoi.
 * Khong ve khung vien hay chu de len van bang (giu 100% giao dien goc), dong thoi
 * khi mo bang Foxit Reader / Adobe Acrobat, bam truc tiep vao con dau / chu ky
 * hoac mo panel Digital Signatures deu hien hop thoai Signature Properties.
 */
const SIGNATURE_PRESETS = {
  // Toa do theo ti le trang, goc tren-trai: x, y la goc tren-trai cua vung; w, h la rong, cao.
  right: { x: 0.5, y: 0.62, w: 0.42, h: 0.28 }, // mac dinh: goc duoi ben phai (noi thuong dong dau + chu ky hieu truong)
  left: { x: 0.08, y: 0.62, w: 0.42, h: 0.28 },
  center: { x: 0.29, y: 0.62, w: 0.42, h: 0.28 },
};

function userError(message) {
  const e = new Error(message);
  e.status = 400;
  e.userFacing = true;
  return e;
}

/**
 * Chuan hoa vi tri vung ky. Nhan: chuoi preset ("right" | "left" | "center"), hoac doi tuong / chuoi JSON
 * { page: "last" | "first" | so trang (tu 1), x, y, w, h } voi x, y, w, h la ti le 0..1 cua trang (goc tren-trai).
 */
function parseSignaturePosition(input) {
  let v = input;
  if (v === undefined || v === null || v === "") v = "right";
  if (typeof v === "string") {
    const t = v.trim();
    if (SIGNATURE_PRESETS[t]) return { page: "last", ...SIGNATURE_PRESETS[t] };
    try {
      v = JSON.parse(t);
    } catch {
      throw userError("Vi tri ky khong hop le (dung right, left, center hoac JSON {page,x,y,w,h}).");
    }
  }
  if (typeof v !== "object" || v === null) throw userError("Vi tri ky khong hop le.");
  const base = SIGNATURE_PRESETS[v.preset] || SIGNATURE_PRESETS.right;
  const pos = { page: v.page === undefined ? "last" : v.page, x: base.x, y: base.y, w: base.w, h: base.h };
  for (const k of ["x", "y", "w", "h"]) {
    if (v[k] !== undefined) {
      const n = Number(v[k]);
      if (!Number.isFinite(n)) throw userError(`Vi tri ky: "${k}" phai la so.`);
      pos[k] = n;
    }
  }
  if (pos.x < 0 || pos.y < 0 || pos.w < 0.05 || pos.h < 0.03 || pos.x + pos.w > 1.0001 || pos.y + pos.h > 1.0001) {
    throw userError("Vi tri ky nam ngoai trang hoac qua nho (x,y>=0; w>=0.05; h>=0.03; x+w<=1; y+h<=1).");
  }
  if (!(pos.page === "last" || pos.page === "first" || (Number.isInteger(Number(pos.page)) && Number(pos.page) >= 1))) {
    throw userError('Vi tri ky: "page" phai la "last", "first" hoac so trang (tu 1).');
  }
  return pos;
}

/** Doi vung ti le (theo hinh hien thi, goc tren-trai) sang toa do PDF (goc duoi-trai), co xu ly trang bi xoay. */
function toPdfRect(pos, width, height, rotation) {
  const rot = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  const corner = (u, v) => {
    if (rot === 90) return [v * width, u * height];
    if (rot === 180) return [width - u * width, v * height];
    if (rot === 270) return [width - v * width, height - u * height];
    return [u * width, height * (1 - v)];
  };
  const [ax, ay] = corner(pos.x, pos.y);
  const [bx, by] = corner(pos.x + pos.w, pos.y + pos.h);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)].map((n) => Math.round(n));
}

/**
 * Ky so PKCS#7 (detached) vao PDF chua ky. Vung bam (widget) trong suot nen KHONG ve gi len van bang
 * (giu 100% giao dien goc); mo bang Foxit/Adobe va bam vao vung do hoac mo panel Digital Signatures
 * deu hien Signature Properties. Chu ky co hieu luc tren TOAN BO file, vi tri chi la noi bam.
 * Tra ve { signed, info: { page, rect } }.
 */
async function signPdfWithInfo(pdfBuffer, { diplomaId = "", reason, location, contactInfo, signerName, position } = {}) {
  const pos = parseSignaturePosition(position);
  if (inspectPdfSignature(pdfBuffer).hasSignature) {
    throw userError("File PDF da co chu ky so. Hay dung ban goc CHUA ky (ky them se lam hong chu ky cu).");
  }
  const { p12Buffer } = loadOrCreateSchoolCert();
  const now = new Date();

  let pdfDoc;
  let pages;
  try {
    pdfDoc = await PDFDocument.load(pdfBuffer, { updateMetadata: false });
    pages = pdfDoc.getPages();
  } catch (e) {
    throw userError("Khong doc duoc file PDF (file hong hoac co mat khau).");
  }
  if (!pages.length) throw userError("File PDF khong co trang nao.");
  const pageNo = pos.page === "last" ? pages.length : pos.page === "first" ? 1 : Number(pos.page);
  if (pageNo > pages.length) throw userError(`PDF chi co ${pages.length} trang, khong co trang ${pageNo}.`);
  const targetPage = pages[pageNo - 1];
  const { width, height } = targetPage.getSize();
  const widgetRect = toPdfRect(pos, width, height, targetPage.getRotation().angle);

  pdflibAddPlaceholder({
    pdfDoc,
    pdfPage: targetPage,
    reason: toAscii(reason, SIGNER_DEFAULTS.reason + (diplomaId ? " (" + diplomaId.slice(0, 14) + "...)" : "")),
    contactInfo: toAscii(contactInfo, SIGNER_DEFAULTS.contact),
    name: toAscii(signerName, SIGNER_DEFAULTS.name),
    location: toAscii(location, SIGNER_DEFAULTS.location),
    signingTime: now,
    widgetRect,
    appName: "DiplomaChain DLU",
  });

  const pdfWithPlaceholder = await pdfDoc.save({ useObjectStreams: false });
  const signer = new P12Signer(p12Buffer, { passphrase: CERT_PASSWORD });
  const signed = await signpdf.sign(Buffer.from(pdfWithPlaceholder), signer);
  return { signed, info: { page: pageNo, rect: widgetRect } };
}

async function signPdfBuffer(pdfBuffer, opts) {
  return (await signPdfWithInfo(pdfBuffer, opts)).signed;
}

function derSlice(buf) {
  if (!buf || buf.length < 2 || buf[0] !== 0x30) return buf;
  const lenByte = buf[1];
  if ((lenByte & 0x80) === 0) return buf.subarray(0, 2 + lenByte);
  const numBytes = lenByte & 0x7f;
  let len = 0;
  for (let i = 0; i < numBytes; i++) len = (len << 8) | buf[2 + i];
  return buf.subarray(0, 2 + numBytes + len);
}

function getFieldVal(attrs, name) {
  const f = attrs && attrs.getField ? attrs.getField(name) : null;
  return f ? f.value : "";
}

/**
 * Doc va kiem tra chu ky so PKCS#7 / X.509 nhung ben trong 1 file PDF.
 */
function inspectPdfSignature(pdfBuffer) {
  if (!Buffer.isBuffer(pdfBuffer)) return { hasSignature: false };
  const str = pdfBuffer.toString("latin1");
  const brMatch = str.match(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  if (!brMatch) {
    return { hasSignature: false };
  }

  const [, s1, l1, s2, l2] = brMatch.map(Number);
  if (s1 + l1 > s2 || s2 + l2 > pdfBuffer.length) {
    return { hasSignature: true, intact: false, error: "ByteRange khong hop le." };
  }

  const contentSlice = str.slice(s1 + l1, s2);
  const hexMatch = contentSlice.match(/<([0-9a-fA-F]+)>/);
  if (!hexMatch) {
    return { hasSignature: true, intact: false, error: "Khong tim thay noi dung chu ky PKCS#7." };
  }

  try {
    const p7Bytes = derSlice(Buffer.from(hexMatch[1], "hex"));
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(p7Bytes));
    const p7 = forge.pkcs7.messageFromAsn1(asn1);

    const signedBytes = Buffer.concat([pdfBuffer.subarray(s1, s1 + l1), pdfBuffer.subarray(s2, s2 + l2)]);
    const digestAlgoOid = forge.asn1.derToOid(p7.rawCapture.digestAlgorithm);
    const algoName = digestAlgoOid === forge.pki.oids.sha256 ? "sha256" : digestAlgoOid === forge.pki.oids.sha1 ? "sha1" : "sha256";
    const dataDigest = crypto.createHash(algoName).update(signedBytes).digest();

    const attrs = p7.rawCapture.authenticatedAttributes;
    let msgDigest = null;
    let signingTime = null;
    if (Array.isArray(attrs)) {
      for (const a of attrs) {
        const oid = forge.asn1.derToOid(a.value[0].value);
        if (oid === forge.pki.oids.messageDigest) {
          msgDigest = Buffer.from(a.value[1].value[0].value, "binary");
        } else if (oid === forge.pki.oids.signingTime) {
          const valNode = a.value[1].value[0];
          signingTime = valNode && valNode.value ? String(valNode.value) : null;
        }
      }
    }

    const cert = p7.certificates && p7.certificates[0];
    if (!cert) {
      return { hasSignature: true, intact: false, error: "Khong tim thay chung thu X.509 trong chu ky." };
    }

    const certPem = forge.pki.certificateToPem(cert);
    const setAsn1 = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs);
    const setDer = Buffer.from(forge.asn1.toDer(setAsn1).getBytes(), "binary");
    const verifyAlgo = algoName === "sha1" ? "RSA-SHA1" : "RSA-SHA256";
    const rsaOk = crypto.createVerify(verifyAlgo).update(setDer).verify(certPem, Buffer.from(p7.rawCapture.signature, "binary"));
    const digestMatch = Boolean(msgDigest && dataDigest.equals(msgDigest));
    const fullCover = s1 === 0 && s2 + l2 === pdfBuffer.length;
    const intact = fullCover && digestMatch && rsaOk;

    const fingerprint = certFingerprintSha256(cert);
    const school = loadOrCreateSchoolCert();
    const matchesSchoolCert = getTrustedFingerprints().has(fingerprint);
    const isCurrentCert = fingerprint === school.fingerprint;
    const certExpiredNow = Date.now() > cert.validity.notAfter.getTime();

    const reasonMatch = str.match(/\/Reason\s*\(([^)]*)\)/);
    const locationMatch = str.match(/\/Location\s*\(([^)]*)\)/);

    return {
      hasSignature: true,
      intact,
      fullCover,
      digestMatch,
      rsaOk,
      matchesSchoolCert,
      isCurrentCert,
      certExpiredNow,
      signer: getFieldVal(cert.subject, "CN") || getFieldVal(cert.subject, "O") || "Unknown",
      organization: getFieldVal(cert.subject, "O") || "",
      email: getFieldVal(cert.subject, "E") || getFieldVal(cert.subject, "emailAddress") || "",
      issuer: getFieldVal(cert.issuer, "CN") || getFieldVal(cert.issuer, "O") || "",
      reason: reasonMatch ? reasonMatch[1] : "",
      location: locationMatch ? locationMatch[1] : "",
      signingTime,
      validFrom: cert.validity.notBefore.toISOString(),
      validTo: cert.validity.notAfter.toISOString(),
      certFingerprint: fingerprint,
    };
  } catch (e) {
    return { hasSignature: true, intact: false, error: "Loi phan tich chu ky PKCS#7: " + e.message };
  }
}

module.exports = {
  loadOrCreateSchoolCert,
  signPdfBuffer,
  signPdfWithInfo,
  toAscii,
  SIGNER_DEFAULTS,
  parseSignaturePosition,
  toPdfRect,
  getTrustedFingerprints,
  inspectPdfSignature,
  CERT_PATH,
  CER_PATH,
};

