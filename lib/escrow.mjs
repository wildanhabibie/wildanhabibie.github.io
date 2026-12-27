// Escrow, Exclusive 15-Minute Lock, Auto-Release & Peer Jury State Machine for PiLocalEyes

export const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes exclusive claim lock
export const JURY_QUORUM = 3; // 3 KYC Pioneers decide disputes

export function normalizeExpiredLocks(missions, nowMs = Date.now()) {
  let changed = false;
  for (const m of missions) {
    if (m.status === "LOCKED" && m.lockExpiresAt && Date.parse(m.lockExpiresAt) <= nowMs) {
      m.status = "OPEN";
      m.lockedBy = null;
      m.lockExpiresAt = null;
      changed = true;
    }
  }
  return changed;
}

export function lockMission(mission, actor, nowMs = Date.now()) {
  if (!mission) return { ok: false, code: 404, error: "Mission not found" };
  if (mission.status !== "OPEN") {
    return { ok: false, code: 409, error: `Mission is currently ${mission.status}` };
  }
  if ((mission.excludedReporters || []).includes(actor)) {
    return {
      ok: false,
      code: 403,
      error: "You were excluded from this round after a prior dispute; another Pioneer must take it.",
    };
  }
  mission.status = "LOCKED";
  mission.lockedBy = actor;
  mission.lockExpiresAt = new Date(nowMs + LOCK_DURATION_MS).toISOString();
  return { ok: true, mission };
}

export function submitProof(mission, actor, { answer, locationNote, photoTag }, nowMs = Date.now()) {
  if (!mission) return { ok: false, code: 404, error: "Mission not found" };
  if (mission.status !== "LOCKED") {
    return { ok: false, code: 409, error: "Mission must be LOCKED to submit proof" };
  }
  if (mission.lockedBy && mission.lockedBy !== actor) {
    return { ok: false, code: 403, error: `Locked exclusively by ${mission.lockedBy}` };
  }
  const cleanAnswer = String(answer || "").trim();
  if (cleanAnswer.length < 8) {
    return { ok: false, code: 400, error: "Report answer must be at least 8 characters" };
  }

  mission.status = "UNDER_REVIEW";
  mission.report = {
    reporter: actor,
    answer: cleanAnswer.slice(0, 500),
    locationNote: String(locationNote || mission.location).trim().slice(0, 120),
    photoTag: String(photoTag || "Verified Live Photo Attached").trim().slice(0, 100),
    submittedAt: new Date(nowMs).toISOString(),
  };
  mission.autoReleaseAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
  return { ok: true, mission };
}

export function openDispute(mission, actor, reason, nowMs = Date.now()) {
  if (!mission) return { ok: false, code: 404, error: "Mission not found" };
  if (mission.status !== "UNDER_REVIEW") {
    return { ok: false, code: 409, error: "Only UNDER_REVIEW missions can be disputed" };
  }
  mission.status = "DISPUTED";
  mission.dispute = {
    openedBy: actor,
    reason: String(reason || "Proof unclear or did not answer the question").trim().slice(0, 240),
    openedAt: new Date(nowMs).toISOString(),
    votes: [], // { juror, verdict: "valid" | "invalid", votedAt }
    resolvedOutcome: null,
  };
  return { ok: true, mission };
}

export function castJuryVote(mission, juror, verdict, nowMs = Date.now()) {
  if (!mission) return { ok: false, code: 404, error: "Mission not found" };
  if (mission.status !== "DISPUTED" || !mission.dispute) {
    return { ok: false, code: 409, error: "Mission is not in DISPUTED state" };
  }
  if (verdict !== "valid" && verdict !== "invalid") {
    return { ok: false, code: 400, error: "Verdict must be 'valid' or 'invalid'" };
  }
  if (mission.dispute.votes.some((v) => v.juror === juror)) {
    return { ok: false, code: 409, error: "Juror already voted on this dispute" };
  }

  mission.dispute.votes.push({ juror, verdict, votedAt: new Date(nowMs).toISOString() });

  const validCount = mission.dispute.votes.filter((v) => v.verdict === "valid").length;
  const invalidCount = mission.dispute.votes.filter((v) => v.verdict === "invalid").length;
  const majority = Math.ceil(JURY_QUORUM / 2); // 2 of 3

  let resolution = null;
  if (validCount >= majority) {
    // Anti-scam: report was valid -> force escrow payout to reporter
    mission.status = "PAID";
    mission.dispute.resolvedOutcome = "PAID_REPORTER";
    mission.paidAt = new Date(nowMs).toISOString();
    mission.paidTo = mission.report?.reporter || mission.lockedBy;
    resolution = "PAID_REPORTER";
  } else if (invalidCount >= majority) {
    // Report was invalid -> keep escrow intact, exclude prior reporter, relay to next Pioneer!
    const badReporter = mission.report?.reporter || mission.lockedBy;
    mission.excludedReporters = Array.from(new Set([...(mission.excludedReporters || []), badReporter].filter(Boolean)));
    mission.round = (mission.round || 1) + 1;
    mission.status = "OPEN";
    mission.lockedBy = null;
    mission.lockExpiresAt = null;
    mission.lastDisputeOutcome = "RELAYED_TO_NEXT_PIONEER";
    mission.report = null;
    mission.dispute = null;
    resolution = "RELAYED_TO_NEXT_PIONEER";
  }

  return { ok: true, mission, resolution };
}
