/**
 * GET /digest/run?secret=MM_DIGEST_SECRET[&date=YYYY-MM-DD][&dry_run=1][&force=1]
 *
 * M4 Scale: daily email digest trigger. Deliberately OUTSIDE /app so an
 * unauthenticated cron with a shared secret can hit it (nested /app routes
 * would drag the admin-auth layout loader along).
 *
 * Semantics (mirrors docs/RUNBOOK_SERVICES.md §4):
 *  - date defaults to yesterday UTC; must be YYYY-MM-DD
 *  - dry_run=1 renders + stores, never sends
 *  - repeated runs on a SENT day return ALREADY_SENT unless force=1
 *  - mail transports, in order: RESEND_API_KEY → MAILGUN_API_KEY+DOMAIN →
 *    none (artifact still stored, status RENDER_ONLY)
 * Response body is the digest HTML (human-readable AND curl-verifiable);
 * X-Digest-* headers carry machine status.
 */
import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import {
  compileDigest,
  runDigest,
  utcDayBounds,
  yesterdayUtc,
} from "../lib/digest.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const secret = String(url.searchParams.get("secret") ?? "");
  const expected = process.env.MM_DIGEST_SECRET ?? "";

  if (!expected) {
    return json({ error: "MM_DIGEST_SECRET is not configured in the environment." }, { status: 503 });
  }
  // Constant-time-ish compare (length leak irrelevant for an opaque secret).
  if (secret.length !== expected.length || secret !== expected) {
    return json({ error: "Invalid or missing secret." }, { status: 401 });
  }

  let date = url.searchParams.get("date") ?? yesterdayUtc();
  date = date.trim();
  try {
    utcDayBounds(date); // validates format + calendrical reality
  } catch {
    return json({ error: "date must be YYYY-MM-DD (real calendar day)." }, { status: 400 });
  }

  const dryRun = url.searchParams.get("dry_run") === "1";
  const force = url.searchParams.get("force") === "1";

  const report = await compileDigest(date);
  const result = await runDigest(report, { dryRun, force });

  return new Response(result.html, {
    status: result.status === "FAILED" ? 502 : 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Digest-Date": report.digestDate,
      "X-Digest-Status": result.status,
      "X-Digest-Transport": result.transport,
      "X-Digest-Stores": String(report.storeRows.length),
    },
  });
};
