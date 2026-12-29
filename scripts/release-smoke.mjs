#!/usr/bin/env node
// Smoke-test a running Artha stack through its public URL, the way a user's browser talks to it.
//
//   node scripts/release-smoke.mjs seed   [BASE_URL]   # register two users, write data, check it, save state
//   node scripts/release-smoke.mjs verify [BASE_URL]   # after `docker compose restart`: data and isolation hold
//
// State (generated credentials and ids) goes to $SMOKE_STATE or /tmp/artha-smoke-state.json.
// Exits non-zero on the first failed check. Uses only the API; the browser suite lives in e2e/.
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const [phase, baseArg] = process.argv.slice(2);
const BASE = (baseArg || process.env.BASE_URL || "http://localhost:3001").replace(/\/$/, "");
const STATE = process.env.SMOKE_STATE || "/tmp/artha-smoke-state.json";
const API = `${BASE}/api/v1`;

let failures = 0;
function check(ok, label, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
  return ok;
}

class Session {
  jar = new Map();
  async req(method, path, body) {
    const headers = {
      "content-type": "application/json",
      cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "),
    };
    const csrf = this.jar.get("csrf_token");
    if (csrf) headers["x-csrf-token"] = decodeURIComponent(csrf);
    const res = await fetch(`${API}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i),
        value = pair.slice(i + 1);
      if (value === "" || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }
  async login(email, password) {
    await this.req("GET", "/auth/csrf-refresh");
    return this.req("POST", "/auth/login", { email, password });
  }
}

const list = (j) => (Array.isArray(j) ? j : (j?.data ?? j?.items ?? j?.transactions ?? []));

async function seed() {
  const health = await fetch(`${API}/health/ready`);
  check(health.ok, "backend ready through the frontend proxy", `HTTP ${health.status}`);

  const users = [];
  for (const who of ["alice", "bob"]) {
    const email = `smoke-${who}-${randomBytes(4).toString("hex")}@example.com`;
    const password = `Sm0ke!${randomBytes(9).toString("base64url")}`;
    const s = new Session();
    const r = await s.req("POST", "/auth/register", { email, password, firstName: who });
    check(r.status === 201 || r.status === 200, `register ${who}`, `HTTP ${r.status}`);
    await s.req("GET", "/auth/csrf-refresh");
    users.push({ who, email, password, s });
  }
  const [alice, bob] = users;

  // Exact-decimal check: 0.10 + 0.20 must be 0.30, and 1000.00 - 333.33 - 0.01 must be 666.66.
  const acc = await alice.s.req("POST", "/accounts", {
    name: "Smoke Savings",
    accountType: "SAVINGS",
    currencyCode: "INR",
    openingBalance: 1000,
  });
  check(acc.status === 201, "alice creates an INR account with opening balance 1000", `HTTP ${acc.status}`);
  const accountId = acc.json?.id;
  const txns = [];
  for (const [amount, payeeName] of [
    [-333.33, "Smoke Rent"],
    [-0.01, "Smoke Paisa"],
    [0.1, "Smoke Ten"],
    [0.2, "Smoke Twenty"],
  ]) {
    const t = await alice.s.req("POST", "/transactions", {
      accountId,
      amount,
      payeeName,
      transactionDate: "2026-11-01",
      currencyCode: "INR",
    });
    check(t.status === 201, `alice adds transaction ${amount}`, `HTTP ${t.status}`);
    txns.push(t.json?.id);
  }
  const got = await alice.s.req("GET", `/accounts/${accountId}`);
  check(
    String(Number(got.json?.currentBalance)) === "666.96",
    "balance is exactly 1000 - 333.33 - 0.01 + 0.10 + 0.20 = 666.96",
    `got ${got.json?.currentBalance}`,
  );

  // Update and delete persist.
  const upd = await alice.s.req("PATCH", `/transactions/${txns[3]}`, { amount: 0.25 });
  check(upd.status === 200, "alice edits a transaction to 0.25", `HTTP ${upd.status}`);
  const del = await alice.s.req("DELETE", `/transactions/${txns[2]}`);
  check(del.status === 200 || del.status === 204, "alice deletes the 0.10 transaction", `HTTP ${del.status}`);
  const after = await alice.s.req("GET", `/accounts/${accountId}`);
  check(
    String(Number(after.json?.currentBalance)) === "666.91",
    "balance after edit+delete is 666.91",
    `got ${after.json?.currentBalance}`,
  );

  // Logout ends the session; logging back in returns the same data.
  const out = await alice.s.req("POST", "/auth/logout");
  check(out.status < 300, "alice logs out", `HTTP ${out.status}`);
  const gone = await alice.s.req("GET", `/accounts/${accountId}`);
  check(gone.status === 401, "after logout the account is not readable", `HTTP ${gone.status}`);
  const relog = await alice.s.login(alice.email, alice.password);
  check(relog.status === 200 || relog.status === 201, "alice logs back in", `HTTP ${relog.status}`);

  // The ordinary surface, on the same rows: one uncategorized debit and one
  // uncategorized credit, so the credit must stay unclassified (never inferred
  // as income) and the debit must be ordinary spending.
  const ordinary = await alice.s.req(
    "GET",
    `/transactions/ordinary-summary?startDate=2026-11-01&endDate=2026-11-30`,
  );
  const inr = ordinary.json?.byCurrency?.INR;
  check(
    ordinary.status === 200 && inr !== undefined,
    "alice reads the ordinary summary with a native INR bucket",
    `HTTP ${ordinary.status}`,
  );
  check(
    Number(inr?.ordinaryExpenses) === 333.34,
    "ordinary expenses net exactly 333.33 + 0.01 = 333.34",
    `got ${inr?.ordinaryExpenses}`,
  );
  check(
    Number(inr?.unclassifiedCredits) === 0.25,
    "an uncategorized credit stays unclassified, not income",
    `got ${inr?.unclassifiedCredits}`,
  );
  check(
    Number(inr?.ordinaryIncome) === 0,
    "ordinary income is zero without an income category",
    `got ${inr?.ordinaryIncome}`,
  );
  check(
    Number(inr?.grossMovement) === 333.59,
    "gross movement is 333.33 + 0.01 + 0.25 = 333.59 (the average numerator)",
    `got ${inr?.grossMovement}`,
  );
  check(
    Number(inr?.ordinaryTransactionCount) === 3,
    "ordinary count is 3 rows",
    `got ${inr?.ordinaryTransactionCount}`,
  );

  writeFileSync(
    STATE,
    JSON.stringify(
      { users: users.map(({ who, email, password }) => ({ who, email, password })), accountId, txns },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  await verify();
}

async function verify() {
  const st = JSON.parse(readFileSync(STATE, "utf8"));
  const [aliceU, bobU] = st.users;
  const alice = new Session(),
    bob = new Session();
  const la = await alice.login(aliceU.email, aliceU.password);
  check(la.status === 200 || la.status === 201, "alice can log in", `HTTP ${la.status}`);
  const lb = await bob.login(bobU.email, bobU.password);
  check(lb.status === 200 || lb.status === 201, "bob can log in", `HTTP ${lb.status}`);

  const acc = await alice.req("GET", `/accounts/${st.accountId}`);
  check(
    acc.status === 200 && String(Number(acc.json?.currentBalance)) === "666.91",
    "alice's balance persisted as 666.91",
    `HTTP ${acc.status}, got ${acc.json?.currentBalance}`,
  );
  const tx = await alice.req("GET", `/transactions?accountIds=${st.accountId}`);
  const payees = list(tx.json)
    .map((t) => t.payeeName)
    .sort();
  check(
    JSON.stringify(payees) === JSON.stringify(["Smoke Paisa", "Smoke Rent", "Smoke Twenty"]),
    "alice's transactions persisted (edit kept, delete gone)",
    payees.join(", "),
  );

  // Isolation: bob must not see or change alice's records.
  const bAcc = await bob.req("GET", `/accounts/${st.accountId}`);
  check(bAcc.status === 404 || bAcc.status === 403, "bob cannot read alice's account by id", `HTTP ${bAcc.status}`);
  const bList = await bob.req("GET", "/accounts");
  check(!list(bList.json).some((a) => a.id === st.accountId), "alice's account is not in bob's account list");
  const bTx = await bob.req("GET", `/transactions/${st.txns[0]}`);
  check(bTx.status === 404 || bTx.status === 403, "bob cannot read alice's transaction by id", `HTTP ${bTx.status}`);
  const bPatch = await bob.req("PATCH", `/transactions/${st.txns[0]}`, { amount: -1 });
  check(bPatch.status === 404 || bPatch.status === 403, "bob cannot edit alice's transaction", `HTTP ${bPatch.status}`);
  const bDel = await bob.req("DELETE", `/accounts/${st.accountId}`);
  check(bDel.status === 404 || bDel.status === 403, "bob cannot delete alice's account", `HTTP ${bDel.status}`);
  const bNew = await bob.req("POST", "/transactions", {
    accountId: st.accountId,
    amount: -5,
    payeeName: "Bob intrusion",
    transactionDate: "2026-11-02",
    currencyCode: "INR",
  });
  check(bNew.status >= 400 && bNew.status < 500, "bob cannot post into alice's account", `HTTP ${bNew.status}`);
  const again = await alice.req("GET", `/accounts/${st.accountId}`);
  check(
    String(Number(again.json?.currentBalance)) === "666.91",
    "alice's balance unchanged after bob's attempts",
    `got ${again.json?.currentBalance}`,
  );

  // Cross-tenant on the ordinary surface: bob's own summary must be empty of
  // alice's rows, whatever their currency buckets look like.
  const bOrd = await bob.req(
    "GET",
    `/transactions/ordinary-summary?startDate=2026-11-01&endDate=2026-11-30`,
  );
  check(
    bOrd.status === 200 && Object.keys(bOrd.json?.byCurrency ?? {}).length === 0,
    "bob's ordinary summary holds none of alice's rows",
    `HTTP ${bOrd.status}, buckets ${Object.keys(bOrd.json?.byCurrency ?? {}).join(",") || "none"}`,
  );
  const bPayee = await bob.req("GET", "/transactions/ordinary-payee-summary");
  check(
    bPayee.status === 400,
    "bob cannot read a payee summary without naming his own payee",
    `HTTP ${bPayee.status}`,
  );
  const aOrd = await alice.req(
    "GET",
    `/transactions/ordinary-summary?startDate=2026-11-01&endDate=2026-11-30`,
  );
  check(
    Number(aOrd.json?.byCurrency?.INR?.ordinaryExpenses) === 333.34,
    "alice's ordinary expenses are unchanged after bob's requests",
    `got ${aOrd.json?.byCurrency?.INR?.ordinaryExpenses}`,
  );

  const anon = await fetch(`${API}/accounts`);
  check(anon.status === 401, "anonymous request is rejected", `HTTP ${anon.status}`);
}

if (phase === "seed") await seed();
else if (phase === "verify") await verify();
else {
  console.error("usage: release-smoke.mjs seed|verify [BASE_URL]");
  process.exit(2);
}
console.log(failures ? `\n${failures} check(s) FAILED` : "\nall checks passed");
process.exit(failures ? 1 : 0);
