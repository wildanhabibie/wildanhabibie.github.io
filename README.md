# PiLocalEyes — On-Demand Local Verification & Peer-Jury Escrow on Pi Network

> **Need eyes on the ground in another city or country? Pay a local KYC Pioneer 1 Pi for a 2-minute real-world check — protected by Escrow, 15-Minute Exclusive Lock, and 3-Pioneer Peer Jury.**

## Live App
- **Live App:** https://wildanhabibie.github.io
- **Privacy Policy:** https://wildanhabibie.github.io/privacy.html
- **Terms of Service:** https://wildanhabibie.github.io/terms.html

## How PiLocalEyes Solves Arrow's Information Paradox
1. **Escrow-First Requests (`OPEN`):** Requesters lock the Pi bounty up front — no ghosting or running away after receiving an answer.
2. **First-Come 1-Slot Exclusive Lock (`LOCKED`, 15-min timer):** Only 1 local Pioneer claims a mission at a time, eliminating wasted duplicate work. Expired locks auto-reopen.
3. **Full Proof Review & 24h Auto-Release (`UNDER_REVIEW` -> `PAID`):** Requester sees the full report & timestamped proof. If satisfied, 1-tap Pi release; if requester disappears for 24h, escrow auto-releases to the reporter.
4. **3-Pioneer KYC Peer Jury Relay (`DISPUTED`):** If the requester flags an unclear/fake report, **no double payment occurs**. A 3-Pioneer Peer Jury votes:
   - **Majority Invalid:** Bounty stays intact and relays to **`OPEN (Round 2)`** for a new Pioneer (previous reporter excluded).
   - **Majority Valid:** Anti-scam protection forces escrow payout to the reporter!

## Local Development & Tests
```bash
npm install
npm test
npm start
```
