require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const axios = require("axios");
const FormData = require("form-data");
const crypto = require("crypto");
const fs = require("fs");
const { encryptBuffer, decryptBuffer } = require("./crypto");
const { signPdfWithInfo, inspectPdfSignature, loadOrCreateSchoolCert, CER_PATH } = require("./pdfSigner");
const mountDbRoutes = require("./routes-db");
const indexer = require("./indexer");
const { Contract, JsonRpcProvider } = require("ethers");
const { createIssuerAuth, rateLimit } = require("./auth");

const app = express();
const PORT = process.env.PORT || 4000;
const PINATA_JWT = process.env.PINATA_JWT || "";
const PINATA_GATEWAY = process.env.PINATA_GATEWAY || "https://gateway.pinata.cloud/ipfs";
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || "http://localhost:5173";
const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15MB
const DIPLOMA_ID_RE = /^0x[0-9a-fA-F]{64}$/;

const allowedOrigins = FRONTEND_ORIGIN.split(",").map((s) => s.trim()).filter(Boolean);
app.use(
  cors({
    origin: allowedOrigins.includes("*")
      ? "*"
      : allowedOrigins.length === 1
      ? allowedOrigins[0]
      : allowedOrigins,
  })
);
app.use(express.json());
// Dung sau reverse proxy (nginx, Cloudflare...) thi dat TRUST_PROXY=1 de rate limit dung IP that cua nguoi dung.
if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);

// ===== Xac thuc + gioi han toc do =====
// Cac endpoint GHI (ky so, tai len IPFS) chi cho vi co ISSUER_ROLE / DEFAULT_ADMIN_ROLE tren contract goi
// (nguoi dung ky 1 thong diep bang MetaMask, xem auth.js). Dat REQUIRE_ISSUER_AUTH=false de tat khi phat trien.
const REQUIRE_ISSUER_AUTH = String(process.env.REQUIRE_ISSUER_AUTH || "true").toLowerCase() !== "false";
let chainContract = null;
let chainIdCache = null;
function getChainContract() {
  if (chainContract || !indexer.enabled || !indexer.info) return chainContract;
  const provider = new JsonRpcProvider(process.env.RPC_URL || indexer.info.rpcUrl);
  chainContract = { provider, contract: new Contract(indexer.info.address, indexer.info.abi, provider) };
  return chainContract;
}
const requireIssuer = REQUIRE_ISSUER_AUTH
  ? createIssuerAuth({
      hasRole: async (role, address) => {
        const c = getChainContract();
        if (!c) throw new Error("chua cau hinh contract");
        return c.contract.hasRole(role, address);
      },
      getContext: async () => {
        const c = getChainContract();
        if (!c) return null;
        if (chainIdCache === null) chainIdCache = Number((await c.provider.getNetwork()).chainId);
        return { chainId: chainIdCache, contract: indexer.info.address };
      },
    })
  : (req, res, next) => next();
if (!REQUIRE_ISSUER_AUTH) console.warn("[auth] REQUIRE_ISSUER_AUTH=false: cac endpoint ky so/tai len KHONG yeu cau xac thuc (chi dung khi phat trien).");

const limitAll = rateLimit({ windowMs: 60 * 1000, max: 300 });
const limitWrite = rateLimit({ windowMs: 60 * 1000, max: 30, message: "Qua nhieu yeu cau ky so/tai len. Vui long thu lai sau 1 phut." });
const limitVerifyPdf = rateLimit({ windowMs: 60 * 1000, max: 20 });
// File/ban ghi theo diplomaId la noi ke tan cong co the thu doan -> gioi han chat de lam cham viec do quet.
const limitLookup = rateLimit({ windowMs: 60 * 1000, max: 60, message: "Tra cuu qua nhanh. Vui long thu lai sau 1 phut." });
app.use("/api", limitAll);
app.use("/api/diplomas", limitLookup);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== "application/pdf" && !file.originalname.toLowerCase().endsWith(".pdf")) {
      return cb(new Error("CHI_CHAP_NHAN_PDF"));
    }
    cb(null, true);
  },
});

// Kiem tra "chu ky" (magic bytes) that cua file PDF, thay vi chi tin vao Content-Type
// do client tu khai bao trong multer.fileFilter (de dang gia mao bang curl/script).
// Moi file PDF hop le luon bat dau bang 5 byte ASCII "%PDF-".
function isRealPdf(buffer) {
  if (!buffer || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

function withPdfUpload(handler) {
  return (req, res) => {
    upload.single("file")(req, res, async (err) => {
      if (err) {
        const message =
          err.message === "CHI_CHAP_NHAN_PDF"
            ? "Chi chap nhan file PDF."
            : err.code === "LIMIT_FILE_SIZE"
            ? "File vuot qua dung luong cho phep (toi da 15MB)."
            : "File khong hop le: " + err.message;
        return res.status(400).json({ error: message });
      }
      if (!req.file) {
        return res.status(400).json({ error: "Thieu file PDF." });
      }
      if (!isRealPdf(req.file.buffer)) {
        return res.status(400).json({
          error: "Noi dung file khong phai PDF hop le (sai dinh dang thuc te, du Content-Type khai bao la PDF).",
        });
      }
      return handler(req, res);
    });
  };
}

async function pinEncryptedToPinata(pdfBuffer, diplomaId) {
  if (!PINATA_JWT) {
    const e = new Error("Server chua cau hinh PINATA_JWT.");
    e.status = 500;
    e.userFacing = true;
    throw e;
  }
  let encrypted;
  try {
    encrypted = encryptBuffer(pdfBuffer, diplomaId);
  } catch (encErr) {
    const e = new Error("Loi ma hoa file phia server: " + encErr.message);
    e.status = 500;
    e.userFacing = true;
    throw e;
  }
  const formData = new FormData();
  // Dat ten file .enc + octet-stream vi noi dung gio la ciphertext, khong con la PDF that.
  formData.append("file", encrypted, { filename: diplomaId + ".enc", contentType: "application/octet-stream" });
  const pinataRes = await axios.post("https://api.pinata.cloud/pinning/pinFileToIPFS", formData, {
    maxBodyLength: Infinity,
    headers: {
      ...formData.getHeaders(),
      Authorization: `Bearer ${PINATA_JWT}`,
    },
  });
  return pinataRes.data.IpfsHash;
}

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "diploma-backend", time: new Date().toISOString() });
});

// Nhan file PDF tu frontend, MA HOA (AES-256-GCM, khoa suy ra tu diplomaId) roi moi
// chuyen tiep len Pinata bang JWT giu kin o server (khong lo ra frontend).
app.post(
  "/api/upload",
  limitWrite,
  requireIssuer,
  withPdfUpload(async (req, res) => {
    const diplomaId = req.body.diplomaId;
    if (!diplomaId || !DIPLOMA_ID_RE.test(diplomaId)) {
      return res.status(400).json({ error: "Thieu hoac sai dinh dang diplomaId (can bytes32 0x...)." });
    }
    try {
      const cid = await pinEncryptedToPinata(req.file.buffer, diplomaId);
      return res.json({ cid });
    } catch (err) {
      console.error("Loi upload len Pinata:", err.message);
      return res.status(err.userFacing ? err.status : 502).json({ error: err.userFacing ? err.message : "Khong the tai file len IPFS luc nay. Thu lai sau." });
    }
  })
);

// Ky so X.509 / PKCS#7 nhung truc tiep vao file PDF (mo bang Foxit/Adobe Reader hien
// hop thoai Signature Properties), sau do tinh SHA-256 cua CHINH ban da ky, ma hoa AES
// va day len IPFS. Tra ve cid, fileHash va ban PDF da ky (base64) de tai ve phat cho SV.
app.post(
  "/api/sign-and-upload",
  limitWrite,
  requireIssuer,
  withPdfUpload(async (req, res) => {
    const diplomaId = req.body.diplomaId;
    if (!diplomaId || !DIPLOMA_ID_RE.test(diplomaId)) {
      return res.status(400).json({ error: "Thieu hoac sai dinh dang diplomaId (can bytes32 0x...)." });
    }
    try {
      const { signed: signedPdf, info: signatureInfo } = await signPdfWithInfo(req.file.buffer, {
        diplomaId,
        reason: req.body.reason,
        // Chi cho nguoi phat hanh ghi de "ly do ky"; ten/noi ky/lien he lay tu .env (PDF_SIGN_*), khong nhan tu client.
        position: req.body.signaturePosition,
      });
      const fileHash = "0x" + crypto.createHash("sha256").update(signedPdf).digest("hex");
      const cid = await pinEncryptedToPinata(signedPdf, diplomaId);
      return res.json({
        cid,
        fileHash,
        signedPdfBase64: signedPdf.toString("base64"),
        signature: signatureInfo,
      });
    } catch (err) {
      console.error("Loi ky so / upload PDF:", err.message);
      return res.status(err.userFacing ? err.status : 502).json({
        error: err.userFacing ? err.message : "Khong the ky so hoac tai file len IPFS luc nay. Thu lai sau.",
      });
    }
  })
);

// Kiem tra chu ky so PKCS#7 / X.509 nhung ben trong 1 file PDF.
app.post(
  "/api/verify-pdf-signature",
  limitVerifyPdf,
  withPdfUpload((req, res) => {
    return res.json(inspectPdfSignature(req.file.buffer));
  })
);

// Tai chung thu so X.509 cong khai cua nha truong (.cer) de them vao Trusted Certificates
// trong Foxit Reader / Adobe Acrobat Reader (chuyen dau hoi vang thanh dau tich xanh).
app.get("/api/pdf-cert", (req, res) => {
  try {
    loadOrCreateSchoolCert();
    const certData = fs.readFileSync(CER_PATH);
    res.set({
      "Content-Type": "application/x-x509-ca-cert",
      "Content-Disposition": 'attachment; filename="dlu-school-cert.cer"',
    });
    return res.send(certData);
  } catch (err) {
    return res.status(500).json({ error: "Khong doc duoc chung thu so: " + err.message });
  }
});

// Dau van tay (SHA-256) cua chung thu so: nguoi dung doi chieu voi gia tri nha truong cong bo o kenh
// doc lap (website chinh thuc, van ban giay) TRUOC KHI them .cer vao Trusted Certificates. Vi chung thu la
// tu ky (khong co CA bao chung), dau van tay chinh la cach duy nhat de biet dung chung thu cua nha truong.
app.get("/api/pdf-cert/fingerprint", (req, res) => {
  try {
    loadOrCreateSchoolCert();
    const x509 = new crypto.X509Certificate(fs.readFileSync(CER_PATH));
    return res.json({
      subject: x509.subject.replace(/\n/g, ", "),
      validFrom: x509.validFrom,
      validTo: x509.validTo,
      fingerprint256: x509.fingerprint256,
      selfSigned: x509.subject === x509.issuer,
    });
  } catch (err) {
    return res.status(500).json({ error: "Khong doc duoc chung thu so: " + err.message });
  }
});

// Tai va GIAI MA lai ban goc cho nguoi xac minh: can biet dung diplomaId (tuc la biet
// dung 5 truong dinh danh van bang - dieu kien nhu khi goi verify()/getDiploma() tren
// contract) thi moi giai ma duoc, ke ca khi ho co san CID.
app.get("/api/diplomas/:diplomaId/file", async (req, res) => {
  const { diplomaId } = req.params;
  const { cid } = req.query;

  if (!DIPLOMA_ID_RE.test(diplomaId || "")) {
    return res.status(400).json({ error: "diplomaId khong hop le." });
  }
  if (!cid || typeof cid !== "string") {
    return res.status(400).json({ error: "Thieu tham so cid." });
  }

  try {
    const gatewayRes = await axios.get(`${PINATA_GATEWAY}/${encodeURIComponent(cid)}`, {
      responseType: "arraybuffer",
      timeout: 20000,
    });
    const encrypted = Buffer.from(gatewayRes.data);

    let decrypted;
    try {
      decrypted = decryptBuffer(encrypted, diplomaId);
    } catch (decErr) {
      console.error("Loi giai ma:", decErr.message);
      return res.status(400).json({
        error: "Khong giai ma duoc file - diplomaId va CID co the khong khop, hoac du lieu tren IPFS da bi hong.",
      });
    }

    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${diplomaId}.pdf"`,
    });
    return res.send(decrypted);
  } catch (fetchErr) {
    console.error("Loi tai tu IPFS gateway:", fetchErr.message);
    return res.status(502).json({ error: "Khong the tai du lieu tu IPFS gateway luc nay. Thu lai sau." });
  }
});

// Middleware bat loi chung - dam bao server khong bao gio crash vi loi khong luong truoc.
mountDbRoutes(app);

app.use((err, req, res, next) => {
  console.error("Loi khong xu ly:", err);
  res.status(500).json({ error: "Loi server noi bo." });
});

app.listen(PORT, () => {
  console.log(`Backend dang chay tai http://localhost:${PORT}`);
  console.log("Dia chi ky so CHINH THUC cua nha truong:", require("./signer").signerAddress, "(dat vao VITE_SIGNER_ADDRESS cua frontend)");
  indexer.start();
});
