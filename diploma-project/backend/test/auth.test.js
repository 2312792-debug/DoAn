// Test xac thuc vi (ISSUER_ROLE) + gioi han toc do cho cac endpoint ghi.
const assert = require("assert");
const express = require("express");
const { Wallet } = require("ethers");
const { createIssuerAuth, buildAuthMessage, rateLimit, ISSUER_ROLE } = require("../auth");

const issuer = new Wallet("0x" + "31".repeat(32));
const stranger = new Wallet("0x" + "32".repeat(32));
const ctx = { chainId: 80002, contract: "0x" + "ab".repeat(20) };
let calls = 0;
const hasRole = async (role, addr) => { calls++; return role === ISSUER_ROLE && addr === issuer.address; };

function startApp(extra) {
  const app = express();
  const auth = createIssuerAuth({ hasRole, getContext: async () => ctx });
  app.post("/w", ...(extra || []), auth, (req, res) => res.json({ ok: true, who: req.issuerAddress }));
  return new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
}
async function headers(wallet, ts, tamperTs) {
  const message = buildAuthMessage({ ...ctx, timestamp: ts });
  const signature = await wallet.signMessage(message);
  return { "x-auth-address": wallet.address, "x-auth-timestamp": String(tamperTs ?? ts), "x-auth-signature": signature };
}
function test(n, f) { return f().then(() => console.log("OK  -", n)).catch((e) => { console.log("FAIL-", n, "->", e.message); process.exitCode = 1; }); }

(async () => {
  const server = await startApp();
  const url = `http://127.0.0.1:${server.address().port}/w`;
  const now = Math.floor(Date.now() / 1000);
  const post = (h) => fetch(url, { method: "POST", headers: h || {} });

  await test("khong gui header xac thuc -> 401", async () => assert.strictEqual((await post()).status, 401));
  await test("vi co ISSUER_ROLE + chu ky dung -> 200", async () => {
    const r = await post(await headers(issuer, now));
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).who, issuer.address);
  });
  await test("vi KHONG co quyen (chu ky dung) -> 403", async () => assert.strictEqual((await post(await headers(stranger, now))).status, 403));
  await test("gia danh: dia chi issuer nhung chu ky cua ke la -> 401", async () => {
    const h = await headers(stranger, now);
    h["x-auth-address"] = issuer.address;
    assert.strictEqual((await post(h)).status, 401);
  });
  await test("sua timestamp sau khi ky -> 401 (chu ky khong khop)", async () => assert.strictEqual((await post(await headers(issuer, now, now + 5))).status, 401));
  await test("chu ky qua han (>10 phut) -> 401", async () => assert.strictEqual((await post(await headers(issuer, now - 3600))).status, 401));
  await test("timestamp o tuong lai xa -> 401", async () => assert.strictEqual((await post(await headers(issuer, now + 3600))).status, 401));
  await test("thong diep ky cho contract/chain khac -> 401", async () => {
    const message = buildAuthMessage({ chainId: 1, contract: ctx.contract, timestamp: now });
    const signature = await issuer.signMessage(message);
    const r = await post({ "x-auth-address": issuer.address, "x-auth-timestamp": String(now), "x-auth-signature": signature });
    assert.strictEqual(r.status, 401);
  });
  await test("ket qua hasRole duoc cache (khong goi RPC moi request)", async () => {
    const before = calls;
    await post(await headers(issuer, now));
    await post(await headers(issuer, now));
    assert.strictEqual(calls, before);
  });
  server.close();

  await test("rate limit: vuot nguong -> 429 co Retry-After", async () => {
    const app = express();
    app.use(rateLimit({ windowMs: 60000, max: 3 }));
    app.get("/x", (req, res) => res.json({ ok: 1 }));
    const s = await new Promise((r) => { const sv = app.listen(0, () => r(sv)); });
    const u = `http://127.0.0.1:${s.address().port}/x`;
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await fetch(u)).status);
    const last = await fetch(u);
    s.close();
    assert.deepStrictEqual(codes, [200, 200, 200, 429, 429]);
    assert.ok(last.headers.get("retry-after"));
  });
  await test("rate limit: sang cua so moi thi duoc dung lai", async () => {
    let t = 1000;
    const lim = rateLimit({ windowMs: 1000, max: 1, now: () => t });
    const mk = () => { const r = { code: 200, set() {}, status(c) { this.code = c; return this; }, json() {} }; return r; };
    const req = { ip: "1.2.3.4" };
    let r1 = mk(), n1 = false; lim(req, r1, () => (n1 = true)); assert.ok(n1);
    let r2 = mk(), n2 = false; lim(req, r2, () => (n2 = true)); assert.ok(!n2 && r2.code === 429);
    t += 1500;
    let r3 = mk(), n3 = false; lim(req, r3, () => (n3 = true)); assert.ok(n3);
  });
  console.log("=== auth tests done ===");
})();
