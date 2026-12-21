import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  isAuthorizedAdminEmail,
  evaluateAdminAccess,
  evaluateCronAuthorization,
  isLocalDevEnvironment,
} from "../src/lib/security/authGuards";
import { GET as versionGet } from "../src/app/api/version/route";
import { GET as cronCheckInGet } from "../src/app/api/cron/check-in/route";
import { POST as devSetKeyPost } from "../src/app/api/dev/set-key/route";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    results.push({ name, passed: false, error: err?.message || String(err) });
    console.error(`FAIL: ${name}\n  ${err?.message || String(err)}`);
  }
}

async function main() {
  const origAdminEmail = process.env.ADMIN_EMAIL;
  const origCronSecret = process.env.CRON_SECRET;
  const origNodeEnv = process.env.NODE_ENV;
  const origVercel = process.env.VERCEL;

  try {
    await runTest("1. Ordinary GET /api/version remains public (200, no diag)", async () => {
      const req = new NextRequest("http://localhost/api/version");
      const res = await versionGet(req);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(body.version);
      assert.equal(body.diag, undefined);
    });

    await runTest("2. Unauthenticated GET /api/version?diag=1 returns 401", async () => {
      process.env.ADMIN_EMAIL = "admin@example.com";
      const req = new NextRequest("http://localhost/api/version?diag=1");
      const res = await versionGet(req);
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.equal(body.diag, undefined);
    });

    await runTest("3. Authenticated non-admin diagnostic access returns 403", async () => {
      process.env.ADMIN_EMAIL = "admin@example.com";
      const check = await evaluateAdminAccess(async () => ({
        id: "user-1",
        email: "regular@example.com",
      }));
      assert.equal(check.ok, false);
      if (!check.ok) {
        assert.equal(check.status, 403);
      }
    });

    await runTest("4. Authenticated admin diagnostic access succeeds (case-insensitive)", async () => {
      process.env.ADMIN_EMAIL = "  Admin@Example.com ";
      const check = await evaluateAdminAccess(async () => ({
        id: "admin-1",
        email: "admin@example.com",
      }));
      assert.equal(check.ok, true);
    });

    await runTest("5. Missing or empty ADMIN_EMAIL fails closed (403) for evolve, telemetry, and diag", async () => {
      delete process.env.ADMIN_EMAIL;
      assert.equal(isAuthorizedAdminEmail("anyone@example.com"), false);
      process.env.ADMIN_EMAIL = "   ";
      assert.equal(isAuthorizedAdminEmail("anyone@example.com"), false);

      const check = await evaluateAdminAccess(async () => ({
        id: "user-2",
        email: "anyone@example.com",
      }));
      assert.equal(check.ok, false);
      if (!check.ok) {
        assert.equal(check.status, 403);
      }
    });

    await runTest("6. Non-admin access to evolve and telemetry is denied", () => {
      assert.equal(isAuthorizedAdminEmail("user@example.com", "admin@example.com"), false);
      assert.equal(isAuthorizedAdminEmail(null, "admin@example.com"), false);
      assert.equal(isAuthorizedAdminEmail("admin@example.com", "admin@example.com"), true);
    });

    await runTest("7. GET /api/cron/check-in fails closed when CRON_SECRET is missing (503) or wrong (401)", async () => {
      delete process.env.CRON_SECRET;
      const reqNoAuth = new NextRequest("http://localhost/api/cron/check-in");
      const resMissing = await cronCheckInGet(reqNoAuth);
      assert.equal(resMissing.status, 503);

      process.env.CRON_SECRET = "super-secret-cron-token";
      const reqWrong = new NextRequest("http://localhost/api/cron/check-in", {
        headers: { authorization: "Bearer wrong-token" },
      });
      const resWrong = await cronCheckInGet(reqWrong);
      assert.equal(resWrong.status, 401);

      const validCheck = evaluateCronAuthorization("Bearer super-secret-cron-token");
      assert.equal(validCheck.ok, true);
    });

    await runTest("8. Unauthenticated POST /api/dev/set-key in local dev returns 401", async () => {
      (process.env as any).NODE_ENV = "development";
      delete process.env.VERCEL;
      process.env.ADMIN_EMAIL = "admin@example.com";
      const req = new NextRequest("http://localhost/api/dev/set-key", {
        method: "POST",
        body: JSON.stringify({ apiKey: "AIzaSyFakeTestKey123456" }),
        headers: { "content-type": "application/json" },
      });
      const res = await devSetKeyPost(req);
      assert.equal(res.status, 401);
    });

    await runTest("9. POST /api/dev/set-key is disabled in production and Vercel environments (403)", async () => {
      assert.equal(isLocalDevEnvironment({ NODE_ENV: "production" }), false);
      assert.equal(isLocalDevEnvironment({ NODE_ENV: "development", VERCEL: "1" }), false);
      assert.equal(isLocalDevEnvironment({ NODE_ENV: "development", VERCEL_ENV: "preview" }), false);
      assert.equal(isLocalDevEnvironment({ NODE_ENV: "development" }), true);

      (process.env as any).NODE_ENV = "production";
      const req = new NextRequest("http://localhost/api/dev/set-key", {
        method: "POST",
        body: JSON.stringify({ apiKey: "AIzaSyFakeTestKey123456" }),
        headers: { "content-type": "application/json" },
      });
      const res = await devSetKeyPost(req);
      assert.equal(res.status, 403);
    });
  } finally {
    if (origAdminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = origAdminEmail;
    if (origCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = origCronSecret;
    (process.env as any).NODE_ENV = origNodeEnv;
    if (origVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercel;
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\nSecurity Summary: ${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main();
