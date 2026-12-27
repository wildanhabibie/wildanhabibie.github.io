#!/usr/bin/env node
/**
 * PiLocalEyes — On-Demand Local Verification & Peer-Jury Escrow on Pi Network
 * Pi Network Compliance:
 *  - Exact CSP frame-ancestors for *.pinet.com & *.minepi.com (no X-Frame-Options)
 *  - Supports GET & HEAD on all read endpoints
 *  - Serves /validation-key.txt dynamically from data/validation-key.txt or env
 *  - Serves /privacy, /terms, /logo.png, /api/qr.svg
 *  - Real Pi SDK v2.0 backend (/api/pi/me, /api/pi/payments/approve, /complete)
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import {
  normalizeExpiredLocks,
  lockMission,
  submitProof,
  openDispute,
  castJuryVote,
} from "./lib/escrow.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.PILOCALEYES_DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "missions.json");
const PI_API_BASE = "https://api.minepi.com/v2";

fs.mkdirSync(DATA_DIR, { recursive: true });

function seedData() {
  const now = Date.now();
  return {
    missions: [
      {
        id: "eye-jkt-1",
        city: "Jakarta, Indonesia",
        spot: "Pasar Baru — Camera Row Entrance",
        category: "Store & Stock Check",
        question: "Is Toko Kamera Jaya open right now and do they have Sony A6400 used stock in the display window?",
        bountyPi: 1.5,
        escrowLocked: true,
        requester: "@wildan",
        status: "OPEN",
        round: 1,
        lockedBy: null,
        lockExpiresAt: null,
        excludedReporters: [],
        report: null,
        dispute: null,
        createdAt: new Date(now - 25 * 60 * 1000).toISOString(),
      },
      {
        id: "eye-sgp-2",
        city: "Singapore",
        spot: "Changi Airport Terminal 3 — Departure Immigration",
        category: "Queue & Traffic",
        question: "How long is the automated immigration queue right now? Need to know if 45 mins is enough.",
        bountyPi: 1.0,
        escrowLocked: true,
        requester: "@nadia_travel",
        status: "UNDER_REVIEW",
        round: 1,
        lockedBy: "@kenji_sg",
        lockExpiresAt: null,
        excludedReporters: [],
        report: {
          reporter: "@kenji_sg",
          answer: "Just passed T3 North immigration 3 mins ago. Automated e-gates are super fast — about 4–6 minutes total, zero bottleneck.",
          locationNote: "Changi T3 Departure Hall North (Verified GPS)",
          photoTag: "Timestamped Queue Photo • 11:38 SGT",
          submittedAt: new Date(now - 6 * 60 * 1000).toISOString(),
        },
        autoReleaseAt: new Date(now + 23.9 * 60 * 60 * 1000).toISOString(),
        dispute: null,
        createdAt: new Date(now - 40 * 60 * 1000).toISOString(),
      },
      {
        id: "eye-bdg-3",
        city: "Bandung, Indonesia",
        spot: "Jl. Dago Atas — Kost Melati Residence",
        category: "Property & Rental",
        question: "Before I pay booking deposit from another city: is the street in front of Kost Melati flooded or noisy from construction?",
        bountyPi: 2.0,
        escrowLocked: true,
        requester: "@farhan_sby",
        status: "DISPUTED",
        round: 1,
        lockedBy: "@anon_scout",
        lockExpiresAt: null,
        excludedReporters: [],
        report: {
          reporter: "@anon_scout",
          answer: "Looks okay from the main road.",
          locationNote: "Dago area",
          photoTag: "Blurry night photo from car window",
          submittedAt: new Date(now - 50 * 60 * 1000).toISOString(),
        },
        dispute: {
          openedBy: "@farhan_sby",
          reason: "Photo is blurry from a moving car and did not check the actual alley in front of Kost Melati.",
          openedAt: new Date(now - 20 * 60 * 1000).toISOString(),
          votes: [
            { juror: "@sinta_kyc", verdict: "invalid", votedAt: new Date(now - 10 * 60 * 1000).toISOString() },
          ],
          resolvedOutcome: null,
        },
        createdAt: new Date(now - 90 * 60 * 1000).toISOString(),
      },
      {
        id: "eye-tyo-4",
        city: "Tokyo, Japan",
        spot: "Akihabara Radio Kaikan 4F",
        category: "Store & Stock Check",
        question: "Check if the limited-edition retro GameBoy shell restock sign is still up at Booth 4B.",
        bountyPi: 2.5,
        escrowLocked: true,
        requester: "@retro_collector",
        status: "OPEN",
        round: 1,
        lockedBy: null,
        lockExpiresAt: null,
        excludedReporters: [],
        report: null,
        dispute: null,
        createdAt: new Date(now - 12 * 60 * 1000).toISOString(),
      },
    ],
    jurorRewards: 1.4,
    completedCount: 18,
    payments: {},
  };
}

function loadStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const store = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      if (normalizeExpiredLocks(store.missions || [])) saveStore(store);
      return store;
    }
  } catch {
    // fallback
  }
  const seeded = seedData();
  saveStore(seeded);
  return seeded;
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function getValidationKey() {
  if (process.env.PI_VALIDATION_KEY) return process.env.PI_VALIDATION_KEY.trim();
  const f1 = path.join(DATA_DIR, "validation-key.txt");
  if (fs.existsSync(f1)) return fs.readFileSync(f1, "utf8").trim();
  const f2 = path.join(__dirname, "validation-key.txt");
  if (fs.existsSync(f2)) return fs.readFileSync(f2, "utf8").trim();
  return "";
}

function setPiHeaders(res, contentType) {
  res.setHeader("Content-Type", contentType);
  res.setHeader(
    "Content-Security-Policy",
    "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com; connect-src 'self' https://socialchain.app https://api.minepi.com https://sdk.minepi.com;"
  );
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

function sendJson(res, status, data, headOnly = false) {
  setPiHeaders(res, "application/json; charset=utf-8");
  res.writeHead(status);
  res.end(headOnly ? "" : JSON.stringify(data));
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 512_000) throw new Error("Payload too large");
  }
  return raw ? JSON.parse(raw) : {};
}

async function callPiApi(endpoint, method, headers = {}, body = undefined) {
  const opts = { method, headers: { "Content-Type": "application/json", ...headers } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`${PI_API_BASE}${endpoint}`, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { ok: res.ok, status: res.status, data: json };
}

function computeStats(store) {
  const openCount = store.missions.filter((m) => m.status === "OPEN").length;
  const reviewCount = store.missions.filter((m) => m.status === "UNDER_REVIEW" || m.status === "LOCKED").length;
  const disputeCount = store.missions.filter((m) => m.status === "DISPUTED").length;
  const paidCount = store.missions.filter((m) => m.status === "PAID").length + (store.completedCount || 0);
  const escrowPi = Math.round(
    store.missions
      .filter((m) => m.status !== "PAID")
      .reduce((s, m) => s + (Number(m.bountyPi) || 0), 0) * 100
  ) / 100;
  return { openCount, reviewCount, disputeCount, paidCount, escrowPi };
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const isGet = req.method === "GET" || req.method === "HEAD";
    const headOnly = req.method === "HEAD";

    try {
      // 1. Domain verification
      if (pathname === "/validation-key.txt" && isGet) {
        const key = getValidationKey();
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.writeHead(key ? 200 : 404);
        res.end(headOnly ? "" : (key || "validation-key not configured yet"));
        return;
      }

      // 2. Health
      if (pathname === "/api/health" && isGet) {
        const store = loadStore();
        return sendJson(
          res,
          200,
          {
            ok: true,
            app: "PiLocalEyes",
            version: "1.0.0",
            stats: computeStats(store),
            validationKeyConfigured: Boolean(getValidationKey()),
            piApiKeyConfigured: Boolean(process.env.PI_API_KEY),
            timestamp: new Date().toISOString(),
          },
          headOnly
        );
      }

      // 3. Scannable QR SVG
      if (pathname === "/api/qr.svg" && isGet) {
        const text = (url.searchParams.get("text") || "").trim().slice(0, 512);
        if (!text) return sendJson(res, 400, { error: "Missing text param" }, headOnly);
        const svg = await QRCode.toString(text, {
          type: "svg",
          margin: 2,
          color: { dark: "#1a0d36", light: "#ffffff" },
        });
        setPiHeaders(res, "image/svg+xml; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.writeHead(200);
        res.end(headOnly ? "" : svg);
        return;
      }

      // 4. Static files
      if ((pathname === "/" || pathname === "/index.html") && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(headOnly ? "" : fs.readFileSync(path.join(__dirname, "public/index.html"), "utf8"));
        return;
      }
      if (pathname === "/privacy" && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(headOnly ? "" : fs.readFileSync(path.join(__dirname, "public/privacy.html"), "utf8"));
        return;
      }
      if (pathname === "/terms" && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(headOnly ? "" : fs.readFileSync(path.join(__dirname, "public/terms.html"), "utf8"));
        return;
      }
      if (pathname === "/logo.png" && isGet) {
        const lp = path.join(__dirname, "public/logo.png");
        if (fs.existsSync(lp)) {
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "public, max-age=86400");
          res.writeHead(200);
          res.end(headOnly ? "" : fs.readFileSync(lp));
          return;
        }
      }

      // 5. Missions Feed & Create (Escrow-first)
      if (pathname === "/api/missions" && isGet) {
        const store = loadStore();
        return sendJson(res, 200, { missions: store.missions, stats: computeStats(store) }, headOnly);
      }

      if (pathname === "/api/missions" && req.method === "POST") {
        const body = await readJsonBody(req);
        const city = String(body.city || "").trim().slice(0, 80);
        const spot = String(body.spot || "").trim().slice(0, 120);
        const question = String(body.question || "").trim().slice(0, 320);
        const category = String(body.category || "Store & Stock Check").trim().slice(0, 48);
        const bountyPi = Math.round((Number(body.bountyPi) || 0) * 1000) / 1000;
        const requester = String(body.requester || "@pioneer").trim().slice(0, 40);

        if (!city || !spot || !question || !(bountyPi > 0)) {
          return sendJson(res, 400, { error: "City, exact spot, question, and positive Pi bounty are required" });
        }

        const store = loadStore();
        const mission = {
          id: `eye-${crypto.randomBytes(4).toString("hex")}`,
          city,
          spot,
          category,
          question,
          bountyPi,
          escrowLocked: true,
          requester,
          status: "OPEN",
          round: 1,
          lockedBy: null,
          lockExpiresAt: null,
          excludedReporters: [],
          report: null,
          dispute: null,
          createdAt: new Date().toISOString(),
        };
        store.missions.unshift(mission);
        saveStore(store);
        return sendJson(res, 201, { mission, stats: computeStats(store) });
      }

      // 6. Lock mission exclusively (15-min timer)
      const lockMatch = pathname.match(/^\/api\/missions\/([a-zA-Z0-9_-]+)\/lock$/);
      if (lockMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const actor = String(body.actor || "@local_pioneer").trim().slice(0, 40);
        const store = loadStore();
        const m = store.missions.find((x) => x.id === lockMatch[1]);
        const result = lockMission(m, actor);
        if (!result.ok) return sendJson(res, result.code, { error: result.error });
        saveStore(store);
        return sendJson(res, 200, { ok: true, mission: result.mission, stats: computeStats(store) });
      }

      // 7. Submit field proof
      const proofMatch = pathname.match(/^\/api\/missions\/([a-zA-Z0-9_-]+)\/submit$/);
      if (proofMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const actor = String(body.actor || "@local_pioneer").trim().slice(0, 40);
        const store = loadStore();
        const m = store.missions.find((x) => x.id === proofMatch[1]);
        const result = submitProof(m, actor, body);
        if (!result.ok) return sendJson(res, result.code, { error: result.error });
        saveStore(store);
        return sendJson(res, 200, { ok: true, mission: result.mission, stats: computeStats(store) });
      }

      // 8. Approve & release escrow
      const approveMatch = pathname.match(/^\/api\/missions\/([a-zA-Z0-9_-]+)\/approve$/);
      if (approveMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const store = loadStore();
        const m = store.missions.find((x) => x.id === approveMatch[1]);
        if (!m) return sendJson(res, 404, { error: "Mission not found" });
        if (m.status !== "UNDER_REVIEW") return sendJson(res, 409, { error: "Mission is not awaiting review" });
        m.status = "PAID";
        m.paidAt = new Date().toISOString();
        m.paidTo = m.report?.reporter || m.lockedBy;
        m.txid = String(body.txid || `escrow-release-${crypto.randomBytes(3).toString("hex")}`);
        saveStore(store);
        return sendJson(res, 200, { ok: true, mission: m, stats: computeStats(store) });
      }

      // 9. Dispute & Peer Jury Relay (no double charge!)
      const disputeMatch = pathname.match(/^\/api\/missions\/([a-zA-Z0-9_-]+)\/dispute$/);
      if (disputeMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const actor = String(body.actor || "@requester").trim().slice(0, 40);
        const store = loadStore();
        const m = store.missions.find((x) => x.id === disputeMatch[1]);
        const result = openDispute(m, actor, body.reason);
        if (!result.ok) return sendJson(res, result.code, { error: result.error });
        saveStore(store);
        return sendJson(res, 200, { ok: true, mission: result.mission, stats: computeStats(store) });
      }

      // 10. Peer Jury Vote (3 KYC Pioneers)
      const voteMatch = pathname.match(/^\/api\/missions\/([a-zA-Z0-9_-]+)\/vote$/);
      if (voteMatch && req.method === "POST") {
        const body = await readJsonBody(req);
        const juror = String(body.juror || "@kyc_juror").trim().slice(0, 40);
        const store = loadStore();
        const m = store.missions.find((x) => x.id === voteMatch[1]);
        const result = castJuryVote(m, juror, body.verdict);
        if (!result.ok) return sendJson(res, result.code, { error: result.error });
        store.jurorRewards = Math.round(((store.jurorRewards || 0) + 0.1) * 100) / 100;
        saveStore(store);
        return sendJson(res, 200, {
          ok: true,
          mission: result.mission,
          resolution: result.resolution,
          stats: computeStats(store),
        });
      }

      // 11. Pi SDK v2.0 Auth & Payments endpoints
      if (pathname === "/api/pi/me" && req.method === "POST") {
        const body = await readJsonBody(req);
        if (!body.accessToken) return sendJson(res, 400, { error: "Missing accessToken" });
        const piRes = await callPiApi("/me", "GET", { Authorization: `Bearer ${body.accessToken}` });
        if (!piRes.ok) return sendJson(res, 401, { error: "Pi token invalid", detail: piRes.data });
        return sendJson(res, 200, { verified: true, user: piRes.data });
      }

      if (pathname === "/api/pi/payments/approve" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { paymentId, missionId } = body;
        if (!paymentId) return sendJson(res, 400, { error: "Missing paymentId" });
        const store = loadStore();
        store.payments[paymentId] = { paymentId, missionId: missionId || null, status: "approved_preview", updatedAt: new Date().toISOString() };
        if (process.env.PI_API_KEY) {
          const piRes = await callPiApi(`/payments/${encodeURIComponent(paymentId)}/approve`, "POST", {
            Authorization: `Key ${process.env.PI_API_KEY}`,
          });
          if (!piRes.ok) return sendJson(res, piRes.status, { error: "Pi approve failed", detail: piRes.data });
          store.payments[paymentId].status = "approved";
        }
        saveStore(store);
        return sendJson(res, 200, { ok: true, payment: store.payments[paymentId] });
      }

      if (pathname === "/api/pi/payments/complete" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { paymentId, txid } = body;
        if (!paymentId || !txid) return sendJson(res, 400, { error: "Missing paymentId or txid" });
        if (process.env.PI_API_KEY) {
          const piRes = await callPiApi(
            `/payments/${encodeURIComponent(paymentId)}/complete`,
            "POST",
            { Authorization: `Key ${process.env.PI_API_KEY}` },
            { txid }
          );
          if (!piRes.ok) return sendJson(res, piRes.status, { error: "Pi complete failed", detail: piRes.data });
        }
        const store = loadStore();
        store.payments[paymentId] = { ...(store.payments[paymentId] || {}), paymentId, txid, status: "completed", completedAt: new Date().toISOString() };
        saveStore(store);
        return sendJson(res, 200, { ok: true, payment: store.payments[paymentId] });
      }

      sendJson(res, 404, { error: "Not found" }, headOnly);
    } catch (err) {
      sendJson(res, 500, { error: err.message || "Internal server error" }, headOnly);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`PiLocalEyes listening on http://0.0.0.0:${PORT}`);
  });
}
