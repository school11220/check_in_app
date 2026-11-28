# First eight security improvements

The running application belongs to `school11220/check_in_app`. The original review examined the older `shivam2931120/EventHub` repository; its findings must not be treated as an audit of current production. This branch starts from canonical commit `3fe1de86bb9853e42b594e455621eefebd62c50f` and recovers the 439 hash-verified source files from deployment `dpl_H3W58fzLEGWEDDGBtC8fDQFb6w1N`. The recovery manifest is `SOURCE_RECOVERY.json`.

| Request | Implementation |
| --- | --- |
| 1. Recover deployed source | Recovery commit and manifest preserve production source and provenance. `/api/release` reports the built commit. The staged production deploy script requires a clean commit. |
| 2. Replace browser-only authentication | Retain canonical Clerk authentication. Page gates, API sessions and dashboard UI use the same server-resolved application permissions. No local-storage staff grant. PWA runtime caching is limited to static assets, excluding account/API responses and staff pages. |
| 3. Protect privileged APIs | Retain canonical route authorization. Remove fallback that granted access after failed database sync. Organization membership cannot elevate application roles. Disabled database users remain disabled during Clerk sync; missing metadata preserves explicit database roles and event assignments. Explicit UNAUTHORIZED metadata revokes access. |
| 4. Remove exposed values | Replace environment-example credentials with placeholders and add a source-only credential scan to CI. Separate cleanup PR: https://github.com/shivam2931120/EventHub/pull/1. Provider revocation and Git-history cleanup are NOT completed. |
| 5. Server-owned pricing | Retain pending-only registration and server-side quote calculation. Existing payment orders keep their frozen quote. Client `isFree`, `status`, and `amount` cannot issue paid tickets. Concurrent free checkout now fails if its ticket changed. |
| 6. Remove mock production payments | Retain canonical removal of PhonePe mock callbacks/demo paid tickets. Only server-priced free/promo orders or captured Razorpay payments issue paid tickets. |
| 7. Bind payment to purchase | Browser confirmations and verified webhook workers share captured-payment settlement. Check provider order/payment IDs, INR, paid amount, amount due and frozen ticket quote. Advisory/row locks and unique payment/order receipts prevent replay and reassignment. Sold counts, promotion usage, tickets and receipt commit together. Cancelled/refunded orders cannot be revived. |
| 8. Secure check-in | Retain role/event scope, paid status and stored-token validation. Conditional admission also checks current token and event, preventing a concurrent transfer from admitting an old token. Timed QR ticket ID and timestamp syntax are validated. Transfer clears the previous account ID. |

## Verification

`npm test` covers recovered application tests, Redis outage behavior, role routing and new security regressions. The new boundary suite exercises actual TypeScript modules with mocked providers/database: inactive users, missing metadata, organization escalation, failed sync, privileged API authentication, client-controlled free/payment fields, captured payment checks, replay, refunded orders, and admission conflicts. It does not prove PostgreSQL concurrency by itself.

`npm run test:payments:db` exercises concurrent settlement, unique receipts, paid-ticket counts and transaction rollback against a disposable local PostgreSQL database. CI creates PostgreSQL 16 and runs it after `prisma db push`. This test refuses remote database hosts and requires `TEST_DATABASE_URL`. The PostgreSQL tests passed in GitHub Actions after correcting the advisory-lock query to return a Prisma-supported value.

Type checking, production compilation, lint (existing warnings), migration checksums and source credential scanning are checked separately. No real charge, refund, provider key rotation or browser Google sign-in is simulated by these unit tests.

## Rollout

Production currently lacks `RAZORPAY_WEBHOOK_SECRET`. Set it in Vercel to the exact endpoint secret configured in Razorpay; do not use an arbitrary new value without updating the provider. Production builds fail preflight until it is configured. Sensitive Clerk values are redacted by Vercel exports; an empty export is not proof of a missing production secret.

Production migration `20261128090000_payment_settlements` adds only a receipt table and unique indexes. The release migration helper preserves the existing migration marker and applies this new migration under the existing advisory lock and transaction. Production Vercel builds run preflight, then migrations, then compile. Preview builds do not migrate production unless explicitly requested.

After configuration and passing CI, run `npm run deploy:production` with Vercel CLI on PATH. It creates a production-target deployment without switching domains. Verify `/api/release` matches the reviewed commit and smoke-test authentication, event visibility, checkout and check-in before `vercel promote <deployment-url>`.

Orders created before frozen quotes existed are rejected if they have no valid quote; reconcile them against provider records rather than accepting guessed prices. Historical paid receipts are recorded only when a correctly bound capture is replayed. Exposed genuine credentials still require provider-side revocation; source cleanup does not resolve that work.
