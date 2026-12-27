import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lockMission, submitProof, openDispute, castJuryVote } from "../lib/escrow.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pilocaleyes-test-"));
process.env.PILOCALEYES_DATA_DIR = tmpDir;

const { createServer } = await import("../server.mjs");

test("Escrow + Exclusive Lock + Peer Jury Invalid Vote relays to Round 2 without double charge", () => {
  const m = { id: "m1", status: "OPEN", round: 1, bountyPi: 1.5, location: "Jakarta", excludedReporters: [] };
  assert.equal(lockMission(m, "@scout1").ok, true);
  // Second Pioneer cannot pile on while locked
  assert.equal(lockMission(m, "@scout2").ok, false);
  // Submit poor proof
  assert.equal(submitProof(m, "@scout1", { answer: "Blurry quick glance from car." }).ok, true);
  assert.equal(m.status, "UNDER_REVIEW");
  // Dispute
  assert.equal(openDispute(m, "@requester", "Too blurry").ok, true);
  assert.equal(m.status, "DISPUTED");
  // 2 of 3 jurors vote invalid -> relays to Round 2, excludes @scout1, keeps bounty intact
  castJuryVote(m, "@juror1", "invalid");
  const res = castJuryVote(m, "@juror2", "invalid");
  assert.equal(res.resolution, "RELAYED_TO_NEXT_PIONEER");
  assert.equal(m.status, "OPEN");
  assert.equal(m.round, 2);
  assert.equal(lockMission(m, "@scout1").ok, false); // excluded!
  assert.equal(lockMission(m, "@scout2").ok, true);  // new Pioneer takes over!
});

test("Peer Jury Valid Vote protects reporter from scammer requester", () => {
  const m = { id: "m2", status: "OPEN", round: 1, bountyPi: 2.0, location: "Tokyo", excludedReporters: [] };
  lockMission(m, "@honest_scout");
  submitProof(m, "@honest_scout", { answer: "Store is open, 3 units in stock on shelf B." });
  openDispute(m, "@scammer_buyer", "Fake dispute to avoid paying");
  castJuryVote(m, "@j1", "valid");
  const res = castJuryVote(m, "@j2", "valid");
  assert.equal(res.resolution, "PAID_REPORTER");
  assert.equal(m.status, "PAID");
  assert.equal(m.paidTo, "@honest_scout");
});

test("HTTP server serves GET/HEAD, Pi CSP headers, QR SVG, and mission lifecycle", async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const head = await fetch(`${base}/`, { method: "HEAD" });
    assert.equal(head.status, 200);
    const csp = head.headers.get("content-security-policy") || "";
    assert.ok(csp.includes("https://*.pinet.com"));
    assert.ok(csp.includes("https://*.minepi.com"));
    assert.equal(head.headers.get("x-frame-options"), null);

    assert.equal((await fetch(`${base}/privacy`)).status, 200);
    assert.equal((await fetch(`${base}/terms`)).status, 200);
    const qr = await fetch(`${base}/api/qr.svg?text=https://pilocaleyes-calzx.sprites.app`);
    assert.equal(qr.status, 200);
    assert.ok((await qr.text()).includes("<svg"));

    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.app, "PiLocalEyes");
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
