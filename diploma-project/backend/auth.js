// Xac thuc nguoi goi API ghi (ky so / tai file len IPFS) + gioi han toc do.
//
// Y tuong: nguoi goi phai chung minh dang giu vi co ISSUER_ROLE (hoac DEFAULT_ADMIN_ROLE) tren
// Smart Contract, bang cach ky 1 thong diep ngan (personal_sign / EIP-191) bang MetaMask.
// Backend khoi phuc dia chi tu chu ky roi hoi contract hasRole(...) -> khong can mat khau, khong
// can luu phien, khong them thu vien moi. Thong diep co han (mac dinh 10 phut) de han che phat lai.
//
// Header gui kem moi request:
//   X-Auth-Address:   dia chi vi (0x...)
//   X-Auth-Timestamp: thoi diem ky (giay, Unix)
//   X-Auth-Signature: chu ky EIP-191 cua thong diep buildAuthMessage(...)
const { verifyMessage, getAddress, isAddress, keccak256, toUtf8Bytes, ZeroHash } = require("ethers");

const ISSUER_ROLE = keccak256(toUtf8Bytes("ISSUER_ROLE"));
const AUTH_TTL_SEC = Number(process.env.AUTH_TTL_SEC || 600);
const CLOCK_SKEW_SEC = 60;
const ROLE_CACHE_MS = 60 * 1000;

/** Thong diep chuan hoa - frontend (utils/contract.js: buildAuthMessage) phai dung DUNG khuon nay. */
function buildAuthMessage({ chainId, contract, timestamp }) {
  return [
    "DIPLOMA-API-AUTH v1",
    `chain:${chainId}`,
    `contract:${String(contract).toLowerCase()}`,
    `ts:${timestamp}`,
  ].join("\n");
}

/**
 * Tao middleware xac thuc. `hasRole(role, address)` tra ve Promise<boolean> (goi contract that
 * trong server.js, hoac gia lap trong test). `getContext()` tra ve { chainId, contract }.
 */
function createIssuerAuth({ hasRole, getContext, now = () => Math.floor(Date.now() / 1000) }) {
  const cache = new Map(); // address -> { ok, until }

  async function isAllowed(address) {
    const hit = cache.get(address);
    if (hit && hit.until > Date.now()) return hit.ok;
    const ok = (await hasRole(ISSUER_ROLE, address)) || (await hasRole(ZeroHash, address));
    cache.set(address, { ok, until: Date.now() + ROLE_CACHE_MS });
    return ok;
  }

  return async function requireIssuer(req, res, next) {
    try {
      const address = String(req.get("x-auth-address") || "").trim();
      const ts = Number(req.get("x-auth-timestamp"));
      const signature = String(req.get("x-auth-signature") || "").trim();
      if (!address || !signature || !Number.isFinite(ts)) {
        return res.status(401).json({ error: "Thieu thong tin xac thuc vi (can ky bang MetaMask voi vi co ISSUER_ROLE)." });
      }
      if (!isAddress(address)) return res.status(401).json({ error: "Dia chi vi khong hop le." });
      const t = now();
      if (ts > t + CLOCK_SKEW_SEC || t - ts > AUTH_TTL_SEC) {
        return res.status(401).json({ error: "Phien xac thuc het han. Hay ky lai bang MetaMask." });
      }
      const ctx = await getContext();
      if (!ctx) return res.status(503).json({ error: "Backend chua cau hinh contract nen khong xac thuc duoc quyen." });
      const message = buildAuthMessage({ chainId: ctx.chainId, contract: ctx.contract, timestamp: ts });
      let recovered;
      try {
        recovered = verifyMessage(message, signature);
      } catch {
        return res.status(401).json({ error: "Chu ky khong hop le." });
      }
      if (getAddress(recovered) !== getAddress(address)) {
        return res.status(401).json({ error: "Chu ky khong khop voi dia chi vi." });
      }
      let allowed;
      try {
        allowed = await isAllowed(getAddress(recovered));
      } catch (e) {
        console.error("Khong kiem tra duoc quyen tren chuoi:", e.message);
        return res.status(503).json({ error: "Khong kiem tra duoc quyen tren blockchain luc nay. Thu lai sau." });
      }
      if (!allowed) {
        return res.status(403).json({ error: "Vi nay khong co ISSUER_ROLE / quyen admin tren Smart Contract." });
      }
      req.issuerAddress = getAddress(recovered);
      return next();
    } catch (e) {
      console.error("Loi middleware xac thuc:", e);
      return res.status(500).json({ error: "Loi server noi bo." });
    }
  };
}

/**
 * Gioi han toc do theo IP, cua so co dinh, khong can thu vien ngoai.
 * Muc dich: lam cham viec do quet diplomaId va lam dung endpoint ton tai nguyen (ky so, giai ma).
 */
function rateLimit({ windowMs, max, message, now = () => Date.now() }) {
  const hits = new Map(); // ip -> { count, resetAt }
  const timer = setInterval(() => {
    const t = now();
    for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
  }, Math.max(windowMs, 1000));
  if (timer.unref) timer.unref();
  return function limiter(req, res, next) {
    const t = now();
    const key = req.ip || (req.socket && req.socket.remoteAddress) || "unknown";
    let h = hits.get(key);
    if (!h || h.resetAt <= t) {
      h = { count: 0, resetAt: t + windowMs };
      hits.set(key, h);
    }
    h.count++;
    res.set("X-RateLimit-Limit", String(max));
    res.set("X-RateLimit-Remaining", String(Math.max(0, max - h.count)));
    if (h.count > max) {
      res.set("Retry-After", String(Math.ceil((h.resetAt - t) / 1000)));
      return res.status(429).json({ error: message || "Qua nhieu yeu cau. Vui long thu lai sau it phut." });
    }
    return next();
  };
}

module.exports = { ISSUER_ROLE, buildAuthMessage, createIssuerAuth, rateLimit };
