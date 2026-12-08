const assert = require("assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { PDFDocument, PDFName, PDFArray, PDFDict } = require("pdf-lib");

process.env.PDF_CERT_PATH = path.join(os.tmpdir(), `pdfcert-test-${Date.now()}`, "school-cert.p12");

const forge = require("node-forge");
const {
  signPdfBuffer,
  signPdfWithInfo,
  parseSignaturePosition,
  toPdfRect,
  inspectPdfSignature,
  loadOrCreateSchoolCert,
} = require("../pdfSigner");

async function rejects(fn, re, label) {
  try {
    await fn();
  } catch (e) {
    assert.ok(e.userFacing && e.status === 400, `${label}: loi phai la userFacing 400`);
    assert.ok(re.test(e.message), `${label}: thong bao khong khop (${e.message})`);
    return;
  }
  assert.fail(label + ": phai nem loi");
}

async function run() {
  const school = loadOrCreateSchoolCert();
  assert.ok(school.fingerprint && school.fingerprint.length === 64, "Phai tao duoc chung thu X.509 hop le");

  const samplePdf = fs.readFileSync(path.join(__dirname, "..", "..", "samples", "mau-van-bang-2312792-goc.pdf"));
  const diplomaId = "0x" + "ab".repeat(32);

  // 1. File chua ky -> hasSignature: false
  const unsignedInfo = inspectPdfSignature(samplePdf);
  assert.strictEqual(unsignedInfo.hasSignature, false);
  console.log("OK  - file PDF goc chua ky -> hasSignature = false");

  // 2. Ky so PDF -> co chu ky PKCS#7, nguyen ven va khop chung thu nha truong
  const signedPdf = await signPdfBuffer(samplePdf, { diplomaId });
  const verified = inspectPdfSignature(signedPdf);
  assert.strictEqual(verified.hasSignature, true);
  assert.strictEqual(verified.intact, true);
  assert.strictEqual(verified.matchesSchoolCert, true);
  assert.ok(verified.signer.includes("Da Lat"));

  // Kiem tra widget chu ky co kich thuoc bam duoc (phu vung con dau/chu ky)
  const doc = await PDFDocument.load(signedPdf, { ignoreEncryption: true });
  const fields = doc.catalog.lookup(PDFName.of("AcroForm"), PDFDict).lookup(PDFName.of("Fields"), PDFArray);
  const sigField = fields.lookup(0, PDFDict);
  const rect = sigField.lookup(PDFName.of("Rect"), PDFArray).asArray().map((n) => n.asNumber());
  assert.ok(rect[2] > rect[0] && rect[3] > rect[1], `Widget Rect phai bam duoc, nhan: ${rect}`);
  console.log("OK  - ky so PDF -> PKCS#7 nguyen ven (intact = true), bam duoc tai vung con dau", rect);

  // 3. Sua 1 byte trong PDF da ky -> phai phat hien mat toan ven (intact = false)
  const tampered = Buffer.from(signedPdf);
  tampered[120] = tampered[120] ^ 0xff;
  const tamperedInfo = inspectPdfSignature(tampered);
  assert.strictEqual(tamperedInfo.hasSignature, true);
  assert.strictEqual(tamperedInfo.intact, false);
  console.log("OK  - sua 1 byte sau khi ky so -> phat hien hong chu ky (intact = false)");

  // 4. Vi tri ky: preset / ti le tuy chinh, trang cuoi / trang bat ky
  const { info: leftInfo } = await signPdfWithInfo(samplePdf, { position: "left" });
  const { info: rightInfo } = await signPdfWithInfo(samplePdf, { position: "right" });
  assert.ok(leftInfo.rect[0] < rightInfo.rect[0], "preset left phai nam ben trai preset right");
  assert.strictEqual(leftInfo.page, 1);
  const custom = await signPdfWithInfo(samplePdf, { position: { page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.1 } });
  assert.ok(inspectPdfSignature(custom.signed).intact);
  console.log("OK  - chon vi tri ky (left/right/tuy chinh) -> chu ky van nguyen ven", leftInfo.rect, rightInfo.rect);

  // 5. Vi tri khong hop le bi tu choi (loi 400 than thien)
  await rejects(() => signPdfBuffer(samplePdf, { position: { x: 0.9, y: 0.1, w: 0.3, h: 0.1 } }), /ngoai trang/, "ngoai trang");
  await rejects(() => signPdfBuffer(samplePdf, { position: "giua-troi" }), /khong hop le/, "preset la");
  await rejects(() => signPdfBuffer(samplePdf, { position: { page: 9 } }), /chi co 1 trang/, "trang khong ton tai");
  console.log("OK  - vi tri ky sai (ngoai trang / preset la / trang khong co) -> bi tu choi ro rang");

  // 6. Doi trang bi xoay: vung tren man hinh phai khop sau khi quy doi
  const w = 600, h = 800;
  const pos = { x: 0.5, y: 0.62, w: 0.4, h: 0.3 };
  assert.deepStrictEqual(toPdfRect(pos, w, h, 0), [300, 64, 540, 304]);
  const r90 = toPdfRect(pos, w, h, 90);
  assert.ok(r90[0] >= 0 && r90[2] <= w && r90[1] >= 0 && r90[3] <= h && r90[2] > r90[0] && r90[3] > r90[1]);
  console.log("OK  - quy doi toa do (trang xoay 0/90) nam trong trang", r90);

  // 7. Khong ky de len file da co chu ky
  await rejects(() => signPdfBuffer(signedPdf, { diplomaId }), /da co chu ky/, "da ky");
  console.log("OK  - PDF da co chu ky so -> tu choi ky them (khong lam hong chu ky cu)");

  // 8. File hong -> thong bao than thien, khong 500
  await rejects(() => signPdfBuffer(Buffer.from("%PDF-1.4\nkhong phai pdf that"), {}), /Khong doc duoc/, "pdf hong");
  console.log("OK  - PDF hong -> loi 400 than thien");

  // 9. Doi chung thu: ban cu duoc tin cay qua thu muc trusted-certs, ban la thi khong
  const oldSigned = signedPdf;
  const trustDir = path.join(path.dirname(process.env.PDF_CERT_PATH), "trusted-certs");
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const other = forge.pki.createCertificate();
  other.publicKey = keys.publicKey;
  other.serialNumber = "02";
  other.validity.notBefore = new Date(Date.now() - 86400000);
  other.validity.notAfter = new Date(Date.now() + 86400000);
  other.setSubject([{ name: "commonName", value: "Gia mao" }]);
  other.setIssuer([{ name: "commonName", value: "Gia mao" }]);
  other.sign(keys.privateKey, forge.md.sha256.create());
  assert.strictEqual(inspectPdfSignature(oldSigned).matchesSchoolCert, true);
  const { getTrustedFingerprints } = require("../pdfSigner");
  assert.ok(getTrustedFingerprints().has(school.fingerprint));
  fs.mkdirSync(trustDir, { recursive: true });
  const fakeFp = require("crypto").createHash("sha256").update(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(other)).getBytes(), "binary")).digest("hex");
  assert.ok(!getTrustedFingerprints().has(fakeFp), "chung thu la chua duoc dua vao -> khong tin cay");
  fs.writeFileSync(path.join(trustDir, "cu.pem"), forge.pki.certificateToPem(other));
  assert.ok(getTrustedFingerprints().has(fakeFp), "chung thu cu dat trong trusted-certs -> duoc tin cay");
  console.log("OK  - danh sach chung thu tin cay (hien tai + trusted-certs) hoat dong");

  // 10. Co bao hieu luc chung thu
  assert.strictEqual(verified.isCurrentCert, true);
  assert.strictEqual(verified.certExpiredNow, false);
  console.log("OK  - bao isCurrentCert / certExpiredNow");

  // 11. Thong tin chu ky tuy chinh (Reason/Location/Contact/Name): bo dau tieng Viet, cat dai, mac dinh khi de trong
  const { toAscii, SIGNER_DEFAULTS } = require("../pdfSigner");
  assert.strictEqual(toAscii("Trường Đại học Đà Lạt — Phòng Đào tạo"), "Truong Dai hoc Da Lat Phong Dao tao");
  assert.strictEqual(toAscii("  \u0001\n  ", "mac dinh"), "mac dinh");
  assert.strictEqual(toAscii("a".repeat(500)).length, 120);
  const custom2 = await signPdfWithInfo(samplePdf, {
    reason: "Cấp bản sao văn bằng",
    location: "Phòng Đào tạo, ĐH Đà Lạt",
    contactInfo: "tuyensinh@dlu.edu.vn",
    signerName: "Hiệu trưởng ĐH Đà Lạt",
  });
  const ins = inspectPdfSignature(custom2.signed);
  assert.ok(ins.intact);
  assert.strictEqual(ins.reason, "Cap ban sao van bang");
  assert.strictEqual(ins.location, "Phong Dao tao, DH Da Lat");
  const raw = custom2.signed.toString("latin1");
  assert.ok(raw.includes("tuyensinh@dlu.edu.vn") && raw.includes("Hieu truong DH Da Lat"));
  const dflt = inspectPdfSignature(signedPdf);
  assert.ok(dflt.reason.startsWith(SIGNER_DEFAULTS.reason) && dflt.location === SIGNER_DEFAULTS.location);
  console.log("OK  - thong tin chu ky tuy chinh (bo dau, cat dai, mac dinh) hien dung trong chu ky");

  // 12. Thong tin chung thu doi bang bien moi truong (khong sua ma): tao chung thu moi o thu muc khac
  const { execFileSync } = require("child_process");
  const out = execFileSync(process.execPath, ["-e", `
    const m = require(${JSON.stringify(require.resolve("../pdfSigner"))});
    const c = m.loadOrCreateSchoolCert().cert;
    const g = (n) => c.subject.getField(n).value;
    console.log(JSON.stringify({ cn: g("CN"), o: g("O"), c: g("C"), years: c.validity.notAfter.getFullYear() - c.validity.notBefore.getFullYear() }));
  `], {
    env: {
      ...process.env,
      PDF_CERT_PATH: path.join(path.dirname(process.env.PDF_CERT_PATH), "env-cert", "c.p12"),
      PDF_SIGN_NAME: "Truong Test (TT)",
      PDF_CERT_ORG: "Đại học Thử Nghiệm",
      PDF_CERT_COUNTRY: "vn",
      PDF_CERT_YEARS: "10",
    },
    encoding: "utf8",
  });
  assert.deepStrictEqual(JSON.parse(out.trim().split("\n").pop()), { cn: "Truong Test (TT)", o: "Dai hoc Thu Nghiem", c: "VN", years: 10 });
  console.log("OK  - chung thu moi lay ten/to chuc/quoc gia/thoi han tu bien moi truong");

  console.log("=== pdfSigner tests done ===");
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exitCode = 1;
});

