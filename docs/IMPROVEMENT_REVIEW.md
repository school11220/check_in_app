> Historical review of `shivam2931120/EventHub`. The running application comes from `school11220/check_in_app`; see `FIRST_EIGHT_IMPLEMENTATION.md` for the corrected baseline and current results. Findings below describe the older repository only.

# EventHub improvement review

Production audit: **35/100 — blocked for redeployment of this checkout**. This is a qualitative engineering assessment, based on the evidence below, not a measured security certification. Unauthenticated privileged APIs and payment-confirmation bypasses are the principal blockers.

## Scope

- Repository: https://github.com/shivam2931120/EventHub
- Branch: `main`; commit: `28effad60921092b6f104b62e5eb99509f6aa051` (January 9, 2026).
- Review date: November 27, 2026.
- Clone: `/home/shivam/check_in_app`.
- GitHub returned one branch (`main`), reported as unprotected.
- **This review is about the cloned GitHub revision, not a fresh security audit of the currently deployed site.** It does not contain the Clerk code and later deployment fixes discussed earlier in this conversation.
- No production credentials were used; no deployed endpoints were probed for vulnerabilities; no email, money, or external notifications were sent. No app code was changed or deployed by this review.

## Verification

- Installed the lockfile using npm 10.9.2 in an isolated temporary tool directory, with dependency lifecycle scripts and npm audit disabled. The host did not have npm on PATH.
- Generated Prisma Client with a dummy local connection string; generation did not connect to a database.
- `tsc --noEmit --incremental false`: passed.
- The documented lint command (`next lint`): opened an interactive setup prompt instead of checking the project.
- Direct flat-config ESLint: **2 errors, 23 warnings**. Both errors are unescaped quote characters at `components/AdminPollManager.tsx:242`.
- Isolated API scenarios used only the built-in mock database and disabled all outbound fetch calls. They confirmed the issues listed below; the temporary harness was removed afterward.
- No automated test suite or CI workflow was present. No external dependency vulnerability scanner was used.
- `next build`: source compilation succeeded, but the clean-checkout build failed while collecting `/api/razorpay/order` because its module initializes Razorpay without a configured `RAZORPAY_KEY_ID` (`key_id or oauthToken is mandatory`). This is a configuration/lazy-initialization issue; no real payment credentials were supplied.

### Locally reproduced failures

1. A caller-supplied `isFree` flag causes a ticket for a paid event to be stored as paid.
2. The administrator ticket-list API returns records without authentication.
3. A pending/unpaid ticket with an incorrect token can be checked in; a repeated scan also succeeds.
4. An unsigned simulated PhonePe callback marks a pending ticket paid.
5. The refund API reports success without a provider refund.
6. GET of an unknown `ticket-*` ID invents a paid demo ticket and token.
7. Malformed token encoding throws instead of returning a failed verification.

## Prioritized improvements

Priorities: **P0** = immediate release blockers; **P1** = business correctness and operational reliability; **P2** = maintainability, performance, usability; **P3** = optional product expansion. The suggestions describe the desired result; they are not implementation changes made during this review.

### 1. Recover the deployed source into version control — P0 · Release reproducibility

**Evidence:** GitHub exposes only main, at January 9 commit 28effad. It has Next.js 14 and no Clerk dependency, while the earlier deployment work in this conversation used a different source tree. Rebuilding this clone will not reproduce those fixes.

**Improvement:** Recover the deployed source, review its diff, commit it, and deploy only a tested commit SHA. Record the SHA on every release.

**Source:** [package.json:1](/home/shivam/check_in_app/package.json:1), [lib/store.tsx:755](/home/shivam/check_in_app/lib/store.tsx:755)

### 2. Remove credential-like values from the public example environment file — P0 · Secrets

**Evidence:** The example contains a database URL with an embedded password and an email-service key-like value. Their validity was not tested, and their values are deliberately omitted here.

**Improvement:** If real, rotate/revoke them immediately, replace examples with obvious placeholders, inspect Git history, and enable secret detection. Cleaning a later commit does not revoke a leaked secret.

**Source:** [.env.example:1](/home/shivam/check_in_app/.env.example:1)

### 3. Replace browser-only login with real server sessions — P0 · Authentication

**Evidence:** The login function contains a hardcoded administrator account. It trusts localStorage for currentUser, compares team passwords in the browser, and treats any currentUser as logged in.

**Improvement:** Use the recovered Clerk integration or another server-verified provider. Remove hardcoded credentials and client-stored passwords; enforce authentication and event-scoped roles on every protected API.

**Source:** [lib/store.tsx:485](/home/shivam/check_in_app/lib/store.tsx:485), [lib/store.tsx:755](/home/shivam/check_in_app/lib/store.tsx:755), [app/api/events/route.ts:20](/home/shivam/check_in_app/app/api/events/route.ts:20)

### 4. Protect ticket data and all ticket actions — P0 · Privacy and ownership

**Evidence:** The admin listing and ticket listing return full records without authentication. A ticket lookup returns the ticket token. Transfer and refund accept a ticket ID without checking ownership.

**Improvement:** Require staff authorization for lists/reports and ownership or a scoped access token for individual tickets. Separate viewing, scanning, transfer, resend, and refund permissions. Return only necessary fields.

**Source:** [app/api/admin/tickets/route.ts:4](/home/shivam/check_in_app/app/api/admin/tickets/route.ts:4), [app/api/tickets/route.ts:157](/home/shivam/check_in_app/app/api/tickets/route.ts:157), [app/api/tickets/[id]/route.ts:43](/home/shivam/check_in_app/app/api/tickets/[id]/route.ts:43), [app/api/tickets/transfer/route.ts:11](/home/shivam/check_in_app/app/api/tickets/transfer/route.ts:11)

### 5. Calculate price and free eligibility on the server — P0 · Pricing

**Evidence:** Ticket creation trusts body.isFree and marks the ticket paid. Razorpay order creation uses a caller-supplied amount. Neither is constrained by an authoritative purchase quote.

**Improvement:** Create a server-side purchase record with validated attendees, event prices, early-bird rules, discounts, quantities, currency, and an immutable integer-paise total. Derive free eligibility from that record.

**Source:** [app/api/tickets/route.ts:69](/home/shivam/check_in_app/app/api/tickets/route.ts:69), [app/api/razorpay/order/route.ts:25](/home/shivam/check_in_app/app/api/razorpay/order/route.ts:25), [components/TicketForm.tsx:70](/home/shivam/check_in_app/components/TicketForm.tsx:70)

### 6. Remove mock payment success from production paths — P0 · Payment confirmation

**Evidence:** PhonePe accepts a transactionId/status mock branch before verifying a callback checksum. Ticket GET invents a paid demo ticket for an unknown ticket-* ID.

**Improvement:** Keep simulated gateways and demo fixtures in explicit development/test environments. Unknown production tickets must return 404, and payment confirmation must require a provider-authenticated event.

**Source:** [app/api/phonepe/callback/route.ts:11](/home/shivam/check_in_app/app/api/phonepe/callback/route.ts:11), [app/api/tickets/[id]/route.ts:99](/home/shivam/check_in_app/app/api/tickets/[id]/route.ts:99), [lib/phonepe.ts:44](/home/shivam/check_in_app/lib/phonepe.ts:44)

### 7. Bind provider payments to the persisted purchase — P0 · Payment integrity

**Evidence:** Razorpay verification checks the supplied signature but then updates the supplied ticketId. It does not first verify that the order belongs to that ticket or validate the captured amount/currency/status. There is no unique payment ID constraint.

**Improvement:** Look up the server-created order, fetch/verify provider payment state, check amount and currency, enforce unique provider IDs, and make settlement transactional and idempotent. Add a signed webhook for recovery when browser verification never arrives.

**Source:** [app/api/razorpay/verify/route.ts:26](/home/shivam/check_in_app/app/api/razorpay/verify/route.ts:26), [app/api/razorpay/verify/route.ts:49](/home/shivam/check_in_app/app/api/razorpay/verify/route.ts:49), [prisma/schema.prisma:77](/home/shivam/check_in_app/prisma/schema.prisma:77)

### 8. Validate tokens, payment, event access, and duplicate scans atomically — P0 · Check-in integrity

**Evidence:** When ticketId is supplied, check-in ignores the supplied token. The single check-in endpoint does not require paid status or reject repeated admission; staff identity and event permission are also missing. Bulk check-in uses a race-prone read-then-update.

**Improvement:** Authorize the scanner and event, validate the issued token, and atomically change only paid, not-yet-admitted tickets. Return a conflict for duplicate scans, and restrict undo with an audit log.

**Source:** [app/api/checkin/route.ts:6](/home/shivam/check_in_app/app/api/checkin/route.ts:6), [app/api/checkin/route.ts:24](/home/shivam/check_in_app/app/api/checkin/route.ts:24), [app/api/checkin/bulk/route.ts:44](/home/shivam/check_in_app/app/api/checkin/bulk/route.ts:44)

### 9. Constrain certificate templates to approved storage — P1 · Network and file access

**Evidence:** The certificate API accepts a templatePath. The service fetches arbitrary HTTP URLs or joins the provided path into public without checking that it stays inside the template directory.

**Improvement:** Resolve templates by a trusted stored ID. Allowlist hosts, block private/internal destinations and unsafe redirects, validate response type/size/timeouts, and check resolved local paths.

**Source:** [app/api/certificates/generate/route.ts:11](/home/shivam/check_in_app/app/api/certificates/generate/route.ts:11), [lib/certificateService.ts:50](/home/shivam/check_in_app/lib/certificateService.ts:50)

### 10. Protect messaging and moderation APIs — P1 · Abuse prevention

**Evidence:** Email, invitation, SMS/WhatsApp, imports, photos, polls, votes, approvals, and deletes lack server authorization or abuse controls. all=true exposes unapproved submissions. Invitations email a plaintext password.

**Improvement:** Use server permissions for moderation and staff operations; use signed, expiring invitations instead of sending passwords. Rate-limit public submissions and messaging, add spam controls, and escape user-controlled email HTML.

**Source:** [app/api/email/send/route.ts:33](/home/shivam/check_in_app/app/api/email/send/route.ts:33), [app/api/team/invite/route.ts:4](/home/shivam/check_in_app/app/api/team/invite/route.ts:4), [app/api/notifications/send/route.ts:22](/home/shivam/check_in_app/app/api/notifications/send/route.ts:22), [app/api/polls/route.ts:8](/home/shivam/check_in_app/app/api/polls/route.ts:8), [app/api/photos/route.ts:7](/home/shivam/check_in_app/app/api/photos/route.ts:7)

### 11. Stop silently switching production writes to process memory — P1 · Persistence

**Evidence:** The Prisma wrapper substitutes an in-memory mock when configuration is missing. Ticket routes also catch database errors and write into a separate Map. Instances and cold starts cannot share or retain these records.

**Improvement:** Permit mock storage only in explicit tests/development. Fail a production write clearly when persistence is unavailable; retry durable jobs and add dependency health checks instead of returning a fake successful booking.

**Source:** [lib/prisma.ts:198](/home/shivam/check_in_app/lib/prisma.ts:198), [lib/ticket-storage.ts:20](/home/shivam/check_in_app/lib/ticket-storage.ts:20), [app/api/tickets/route.ts:88](/home/shivam/check_in_app/app/api/tickets/route.ts:88)

### 12. Fulfil every ticket in a purchase — P1 · Multi-ticket checkout

**Evidence:** Checkout creates and passes multiple ticket IDs to order creation, but its verification callback sends only the primary ID, and verification updates only that one ticket.

**Improvement:** Use a persisted Purchase/Order relation and settle all its tickets in one transaction. Send an order-level confirmation with every ticket, and test partial failures and duplicate callbacks.

**Source:** [components/TicketForm.tsx:203](/home/shivam/check_in_app/components/TicketForm.tsx:203), [components/TicketForm.tsx:237](/home/shivam/check_in_app/components/TicketForm.tsx:237), [app/api/razorpay/verify/route.ts:49](/home/shivam/check_in_app/app/api/razorpay/verify/route.ts:49)

### 13. Implement actual provider refunds and a refund state machine — P1 · Refunds

**Evidence:** The refund endpoint updates the local status to refunded, returns success, and contains a comment saying that the Razorpay refund API would be called in production. It also accepts an arbitrary refundAmount.

**Improvement:** Validate an authorized refund against captured and previously refunded amounts. Persist requested/pending/succeeded/failed refunds, call the provider idempotently, reconcile notifications, and show the actual outcome.

**Source:** [app/api/tickets/refund/route.ts:46](/home/shivam/check_in_app/app/api/tickets/refund/route.ts:46)

### 14. Enforce capacity, publication, and sales deadlines on the server — P1 · Inventory

**Evidence:** The UI displays sold-out state, but ticket creation does not check capacity, isActive, or registrationDeadline. The API code never increments/decrements soldCount.

**Improvement:** Reserve inventory transactionally, expire unpaid holds, prevent overselling under concurrent requests, and reconcile counters after settlement/refund/cancellation. Validate sales windows on all purchase paths.

**Source:** [app/api/tickets/route.ts:36](/home/shivam/check_in_app/app/api/tickets/route.ts:36), [app/page.tsx:130](/home/shivam/check_in_app/app/page.tsx:130), [prisma/schema.prisma:23](/home/shivam/check_in_app/prisma/schema.prisma:23)

### 15. Make related database changes transactional — P1 · Atomic writes

**Evidence:** Group creation and attendee creation are separate writes; order creation updates tickets individually and ignores update failures. A mid-operation failure can leave an orphaned group or untracked payment order.

**Improvement:** Define transaction boundaries and idempotency keys for purchases/imports/groups. For external provider calls, persist intent and reconcile recoverable failures instead of hiding them.

**Source:** [app/api/groups/route.ts:65](/home/shivam/check_in_app/app/api/groups/route.ts:65), [app/api/razorpay/order/route.ts:71](/home/shivam/check_in_app/app/api/razorpay/order/route.ts:71)

### 16. Persist team membership, settings, promotions, surveys, and waitlists centrally — P1 · Shared configuration

**Evidence:** These controls primarily update localStorage or React state. Another administrator/browser/visitor does not receive the change. Some ticket editing/deletion actions also only change local state.

**Improvement:** Create database models and authorized APIs; persist changes before reporting success. Use browser storage for preferences and drafts only.

**Source:** [lib/store.tsx:793](/home/shivam/check_in_app/lib/store.tsx:793), [lib/store.tsx:809](/home/shivam/check_in_app/lib/store.tsx:809), [lib/store.tsx:831](/home/shivam/check_in_app/lib/store.tsx:831), [lib/store.tsx:843](/home/shivam/check_in_app/lib/store.tsx:843), [lib/store.tsx:870](/home/shivam/check_in_app/lib/store.tsx:870), [lib/store.tsx:721](/home/shivam/check_in_app/lib/store.tsx:721)

### 17. Validate and allowlist every request body — P1 · Input contracts

**Evidence:** Multiple routes use request.json directly; event and group updates pass caller-provided fields to Prisma. Attendee arrays, string sizes, quantities, dates, enum values, and ranges are inconsistently checked.

**Improvement:** Adopt shared runtime schemas, reject unknown privileged fields, cap batch/body sizes, validate every attendee, and define consistent 400/401/403/404/409/429/503 responses.

**Source:** [app/api/events/route.ts:22](/home/shivam/check_in_app/app/api/events/route.ts:22), [app/api/events/route.ts:40](/home/shivam/check_in_app/app/api/events/route.ts:40), [app/api/groups/[id]/route.ts:45](/home/shivam/check_in_app/app/api/groups/[id]/route.ts:45), [app/api/tickets/route.ts:19](/home/shivam/check_in_app/app/api/tickets/route.ts:19)

### 18. Unify token generation and safe verification — P1 · Token handling

**Evidence:** Some routes require TICKET_SECRET_KEY, others use an empty or fixed fallback. Imported ticket tokens use Math.random. timingSafeEqual throws on malformed lengths, and token generation differs across free/paid/transfer paths.

**Improvement:** Require a validated secret, generate cryptographically random per-ticket credentials or consistently signed payloads, compare safely after validating encoding/length, and rotate credentials on transfer/reissue.

**Source:** [lib/utils.ts:7](/home/shivam/check_in_app/lib/utils.ts:7), [lib/utils.ts:24](/home/shivam/check_in_app/lib/utils.ts:24), [app/api/tickets/route.ts:69](/home/shivam/check_in_app/app/api/tickets/route.ts:69), [app/api/tickets/transfer/route.ts:7](/home/shivam/check_in_app/app/api/tickets/transfer/route.ts:7), [app/api/attendees/import/route.ts:83](/home/shivam/check_in_app/app/api/attendees/import/route.ts:83)

### 19. Use a durable delivery queue — P1 · Delivery reliability

**Evidence:** Free-ticket email is started without awaiting completion. Paid-ticket email is coupled to the verification HTTP request. Retry state, deduplication, and delivery recovery are not persisted.

**Improvement:** Persist a delivery job with the purchase transaction, process it asynchronously with bounded retries/backoff, record provider IDs, and expose a safe resend path with status. Handle email failure independently from payment success.

**Source:** [app/api/tickets/route.ts:117](/home/shivam/check_in_app/app/api/tickets/route.ts:117), [app/api/razorpay/verify/route.ts:81](/home/shivam/check_in_app/app/api/razorpay/verify/route.ts:81), [app/api/tickets/[id]/resend/route.ts:48](/home/shivam/check_in_app/app/api/tickets/[id]/resend/route.ts:48)

### 20. Report captured prices rather than current event prices — P1 · Accounting accuracy

**Evidence:** Reports calculate revenue using the current event.price, so early-bird discounts and later price edits change historical revenue. Refunded tickets are excluded from paidTickets and then subtracted again for netRevenue.

**Improvement:** Store amount paid, discount, fees, and refunds per purchase in paise; aggregate a settlement ledger. Add regression tests for price changes, discounted sales, free orders, partial refunds, and full refunds.

**Source:** [app/api/events/report/route.ts:40](/home/shivam/check_in_app/app/api/events/report/route.ts:40), [app/api/events/report/route.ts:61](/home/shivam/check_in_app/app/api/events/report/route.ts:61), [prisma/schema.prisma:60](/home/shivam/check_in_app/prisma/schema.prisma:60)

### 21. Ship valid templates and fix template-path conventions — P1 · Certificates

**Evidence:** No certificate PDF templates exist in the checked-in public directory. Batch generation passes public/templates/... while the service prepends another public directory, producing a doubled prefix.

**Improvement:** Use one template-ID convention, ship or upload validated templates, check their existence before enabling generation, and test both single and batch certificates from a fresh checkout.

**Source:** [app/api/certificates/batch/route.ts:92](/home/shivam/check_in_app/app/api/certificates/batch/route.ts:92), [lib/certificateService.ts:55](/home/shivam/check_in_app/lib/certificateService.ts:55), [public/](/home/shivam/check_in_app/public/)

### 22. Use durable object storage rather than writing into public — P1 · Certificate delivery

**Evidence:** Certificate generation writes PDFs under the application public directory and stores those generated URLs. This does not provide durable, shared storage across server instances.

**Improvement:** Upload generated files to object storage with private access or expiring download URLs, store file metadata, avoid collisions for duplicate names, and define retention/deletion.

**Source:** [lib/certificateService.ts:130](/home/shivam/check_in_app/lib/certificateService.ts:130), [app/api/certificates/generate/route.ts:63](/home/shivam/check_in_app/app/api/certificates/generate/route.ts:63)

### 23. Make CSV processing safe and reliable — P1 · Imports and exports

**Evidence:** Imports create paid tickets with weak tokens and only a read-before-insert duplicate check. Exports quote cells without escaping embedded quotes or handling spreadsheet formula prefixes.

**Improvement:** Restrict imports to authorized staff; validate and preview bounded batches, use transactions and deliberate uniqueness policy, produce row-level errors, and use a correct CSV encoder with formula-injection protection.

**Source:** [app/api/attendees/import/route.ts:40](/home/shivam/check_in_app/app/api/attendees/import/route.ts:40), [components/AttendeeInsights.tsx:129](/home/shivam/check_in_app/components/AttendeeInsights.tsx:129), [app/api/events/report/route.ts:98](/home/shivam/check_in_app/app/api/events/report/route.ts:98)

### 24. Separate loading, errors, empty results, and not-found states — P2 · Data loading

**Evidence:** The event page immediately renders Event not found when its context has not fetched events yet. Store fetch failures are largely console-only, and there is no shared loading/error state for the initial events request.

**Improvement:** Represent these states explicitly, use server loading/not-found boundaries where appropriate, and provide retry actions. Treat a failed backend request differently from a real empty event list or denied role.

**Source:** [app/event/[id]/page.tsx:159](/home/shivam/check_in_app/app/event/[id]/page.tsx:159), [app/event/[id]/page.tsx:177](/home/shivam/check_in_app/app/event/[id]/page.tsx:177), [lib/store.tsx:567](/home/shivam/check_in_app/lib/store.tsx:567)

### 25. Do not show success or remove data before confirming a save — P2 · Mutation UX

**Evidence:** Event delete removes the event locally without checking the response status. Other mutation helpers swallow failures. Some ticket administration controls only mutate React state.

**Improvement:** Return typed outcomes, surface backend errors in the UI, disable duplicate submissions, await successful persistence, and roll back optimistic updates on failure.

**Source:** [lib/store.tsx:605](/home/shivam/check_in_app/lib/store.tsx:605), [lib/store.tsx:646](/home/shivam/check_in_app/lib/store.tsx:646), [lib/store.tsx:721](/home/shivam/check_in_app/lib/store.tsx:721)

### 26. Paginate and scope reads on the server — P2 · Query scale

**Evidence:** Ticket/event/group/report lists can load all records. Polling and the global store repeatedly fetch broad data, and group responses can include many attendee records.

**Improvement:** Add server pagination/search/filtering, narrow field selections, role/event scoping, and query indexes based on measured slow queries. Stream large exports or generate them in jobs.

**Source:** [app/api/admin/tickets/route.ts:6](/home/shivam/check_in_app/app/api/admin/tickets/route.ts:6), [app/api/groups/route.ts:13](/home/shivam/check_in_app/app/api/groups/route.ts:13), [lib/store.tsx:551](/home/shivam/check_in_app/lib/store.tsx:551), [components/LivePollQA.tsx:59](/home/shivam/check_in_app/components/LivePollQA.tsx:59)

### 27. Split the administrator page and global store — P2 · Frontend architecture

**Evidence:** The admin page contains 2,341 lines and the store 909 lines. Unrelated UI, business logic, persistence, and shared state are coupled, and any signed-in currentUser is initially considered an admin session.

**Improvement:** Extract route-based feature screens, typed API clients, and domain services. Keep session/permissions separate from event data, and divide state by feature to avoid broad rerenders.

**Source:** [app/admin/page.tsx:1](/home/shivam/check_in_app/app/admin/page.tsx:1), [lib/store.tsx:470](/home/shivam/check_in_app/lib/store.tsx:470)

### 28. Stop bootstrapping admin data for all visitors — P2 · Public-page performance

**Evidence:** AppProvider wraps the entire site, and its mount fetches /api/admin/tickets even when the visitor is on a public page. Event data is also fetched by the store and separately by TicketForm.

**Improvement:** Move staff-only loading inside protected layouts and share cached public event queries. Deduplicate requests and cancel stale fetches on route/filter changes.

**Source:** [app/layout.tsx:36](/home/shivam/check_in_app/app/layout.tsx:36), [lib/store.tsx:551](/home/shivam/check_in_app/lib/store.tsx:551), [components/TicketForm.tsx:96](/home/shivam/check_in_app/components/TicketForm.tsx:96)

### 29. Render public event data on the server — P2 · Rendering and SEO

**Evidence:** The homepage and event detail rely on client context for primary content, and metadata is global rather than event-specific.

**Improvement:** Use server-rendered event pages with event-level title/description/social images, real 404 responses, canonical URLs, sitemap/robots support, and structured event data. Cache and revalidate public data deliberately.

**Source:** [app/page.tsx:1](/home/shivam/check_in_app/app/page.tsx:1), [app/event/[id]/page.tsx:152](/home/shivam/check_in_app/app/event/[id]/page.tsx:152), [app/layout.tsx:12](/home/shivam/check_in_app/app/layout.tsx:12)

### 30. Load large libraries only where used — P2 · Assets and bundles

**Evidence:** PDF, canvas, ZIP, chart, and spreadsheet packages serve specialized workflows while public pages share a broad provider/client shell. Event cards use ordinary img tags.

**Improvement:** Measure bundle sizes, dynamically import heavy admin/export components, resize/optimize event images, set dimensions and appropriate loading behavior, and avoid huge data-URL images in shared event responses.

**Source:** [package.json:14](/home/shivam/check_in_app/package.json:14), [app/admin/page.tsx:1](/home/shivam/check_in_app/app/admin/page.tsx:1), [app/page.tsx:142](/home/shivam/check_in_app/app/page.tsx:142), [components/admin/EventModal.tsx:283](/home/shivam/check_in_app/components/admin/EventModal.tsx:283)

### 31. Make dialogs and forms keyboard/screen-reader usable — P2 · Accessibility

**Evidence:** The event modal is a generic overlay with an icon-only close button and visually adjacent labels lacking explicit input associations. Focus containment/restoration and modal semantics are absent.

**Improvement:** Use accessible dialog primitives, associated labels, descriptive control names, keyboard dismissal, focus restoration, visible focus styles, and live status announcements. Check contrast and mobile target sizes.

**Source:** [components/admin/EventModal.tsx:70](/home/shivam/check_in_app/components/admin/EventModal.tsx:70), [components/admin/EventModal.tsx:90](/home/shivam/check_in_app/components/admin/EventModal.tsx:90)

### 32. Make payment lifecycle and recovery explicit — P2 · Checkout experience

**Evidence:** The loading flag is reset immediately after opening the asynchronous Razorpay modal. Verification errors in the callback lack a surrounding recovery flow, and successful multi-ticket checkout redirects only to the primary ticket.

**Improvement:** Track creating-order, awaiting-payment, verifying, paid, cancelled, and failed states. Handle modal close, script failure, retries, refresh recovery, and show every ticket in the order.

**Source:** [components/TicketForm.tsx:223](/home/shivam/check_in_app/components/TicketForm.tsx:223), [components/TicketForm.tsx:279](/home/shivam/check_in_app/components/TicketForm.tsx:279)

### 33. Centralize zero values, rounding, and time zones — P2 · Money and date rules

**Evidence:** Early-bird pricing uses earlyBirdPrice || price, which discards an intentional zero price. Event date/time values are split and often interpreted in the browser local zone. Currency conversion is repeated across forms.

**Improvement:** Use explicit null checks, integer paise and validated rounding, a stored event time zone, and shared formatting/range validation. Test zero-price early bird, deadlines, midnight, and users in different zones.

**Source:** [components/TicketForm.tsx:73](/home/shivam/check_in_app/components/TicketForm.tsx:73), [components/admin/EventModal.tsx:58](/home/shivam/check_in_app/components/admin/EventModal.tsx:58), [prisma/schema.prisma:16](/home/shivam/check_in_app/prisma/schema.prisma:16)

### 34. Protect votes and moderation state from lost updates — P2 · Concurrent interactions

**Evidence:** Poll votes and Q&A answers read the current array, modify it locally, and write the entire result. Repeated voting and unauthenticated moderation are not distinguished.

**Improvement:** Use per-voter records/uniqueness rules, atomic counters or transactions, validated option indexes, and authorization for approvals, edits, answers, and deletion. Add polling backoff or subscriptions where justified.

**Source:** [app/api/polls/route.ts:73](/home/shivam/check_in_app/app/api/polls/route.ts:73), [app/api/polls/route.ts:103](/home/shivam/check_in_app/app/api/polls/route.ts:103)

### 35. Make settings match the generated document — P2 · Certificate controls

**Evidence:** The service always embeds TimesRomanBoldItalic even though fontFamily is configurable. Position and size options use || defaults, discarding valid zero coordinates.

**Improvement:** Apply supported font selections, validate settings against the page bounds, use nullish defaults, support required character sets, and provide a preview that uses the same rendering code.

**Source:** [lib/certificateService.ts:70](/home/shivam/check_in_app/lib/certificateService.ts:70), [lib/certificateService.ts:77](/home/shivam/check_in_app/lib/certificateService.ts:77)

### 36. Repair lint and add repeatable verification scripts — P1 · Quality gates

**Evidence:** There is no test or typecheck script. next lint opens an interactive setup prompt with the current flat configuration. Direct ESLint execution found 2 errors and 23 warnings; direct TypeScript validation passed.

**Improvement:** Make lint/typecheck/test/build run unattended from a clean checkout, fix lint errors, add CI, and require successful checks before release. Keep tool versions and the lockfile reproducible.

**Source:** [package.json:5](/home/shivam/check_in_app/package.json:5), [eslint.config.mjs:1](/home/shivam/check_in_app/eslint.config.mjs:1), [components/AdminPollManager.tsx:242](/home/shivam/check_in_app/components/AdminPollManager.tsx:242)

### 37. Test the business and authorization boundaries — P1 · Regression coverage

**Evidence:** No committed automated tests or CI workflows were found. The isolated local review reproduced failures in free eligibility, admin access, token/payment check-in, repeated scans, mock payment confirmation, fake refunds, demo ticket issuance, and malformed-token handling.

**Improvement:** Add API authorization matrices, server pricing tests, payment replay/mismatch/multi-ticket tests, real PostgreSQL concurrency tests, and browser checkout/check-in/error-state tests using safe test accounts.

**Source:** [package.json:5](/home/shivam/check_in_app/package.json:5), [app/api/](/home/shivam/check_in_app/app/api/), [prisma/schema.prisma:1](/home/shivam/check_in_app/prisma/schema.prisma:1)

### 38. Commit migrations and deploy them safely — P1 · Database lifecycle

**Evidence:** The repository has a Prisma schema and seed but no migration history. README directs deployments to prisma db push.

**Improvement:** Create reviewed versioned migrations, check drift in CI, test upgrades against a disposable database, back up production, and run controlled migration deployment before traffic promotion.

**Source:** [prisma/schema.prisma:1](/home/shivam/check_in_app/prisma/schema.prisma:1), [prisma/seed.ts:1](/home/shivam/check_in_app/prisma/seed.ts:1), [README.md:70](/home/shivam/check_in_app/README.md:70)

### 39. Make fresh-checkout configuration truthful and explicit — P1 · Environment contract

**Evidence:** The schema reads POSTGRES_PRISMA_URL while .env.example and README primarily describe DATABASE_URL. README refers to Stripe, but code uses Razorpay/PhonePe. The example also omits the server-side RAZORPAY_KEY_ID required by order creation. Missing configuration can silently enable memory mode or fail provider initialization.

**Improvement:** Publish one validated environment schema with placeholder-only examples, explicit payment/test modes, startup diagnostics, and the same variable names in local setup, CI, and hosting.

**Source:** [prisma/schema.prisma:1](/home/shivam/check_in_app/prisma/schema.prisma:1), [.env.example:1](/home/shivam/check_in_app/.env.example:1), [README.md:1](/home/shivam/check_in_app/README.md:1), [app/api/razorpay/order/route.ts:16](/home/shivam/check_in_app/app/api/razorpay/order/route.ts:16)

### 40. Add dependency health, structured errors, and recovery visibility — P2 · Operations

**Evidence:** The app has no committed health/readiness endpoint, delivery/job monitoring, or release runbook. Logs include ticket and recipient details, and several APIs return raw exception messages.

**Improvement:** Add dependency-aware readiness, request IDs, redacted structured logs, error monitoring, queue/payment reconciliation metrics, and actionable alerts. Separate infrastructure failures from authorization and empty-data states.

**Source:** [app/api/razorpay/verify/route.ts:86](/home/shivam/check_in_app/app/api/razorpay/verify/route.ts:86), [app/api/tickets/route.ts:149](/home/shivam/check_in_app/app/api/tickets/route.ts:149), [lib/brevo.ts:71](/home/shivam/check_in_app/lib/brevo.ts:71), [vercel.json:1](/home/shivam/check_in_app/vercel.json:1)

### 41. Add protected releases, backups, audit logs, and rollback — P1 · Release safety

**Evidence:** The GitHub branch response reports main as unprotected; there is no CI workflow, migration recovery path, or application audit-log model in this checkout.

**Improvement:** Protect the default branch with reviewed changes and checks, deploy previews from commits, promote after smoke tests, document app/database rollback compatibility, and record staff actions on refunds/transfers/check-ins/role changes.

**Source:** [prisma/schema.prisma:1](/home/shivam/check_in_app/prisma/schema.prisma:1), [vercel.json:1](/home/shivam/check_in_app/vercel.json:1), GitHub branch metadata

### 42. Review and update dependencies deliberately — P2 · Maintenance

**Evidence:** The lockfile pins Next 14.2.35, React 18.3.1, xlsx 0.18.5, and other packages; .npmrc globally enables legacy-peer-deps. No dependency-update workflow is committed. This review did not query a vulnerability scanner.

**Improvement:** Run an approved dependency advisory check, review framework/library support and changelogs, remove unused packages, make peer dependencies compatible, and automate reviewed patch updates. Do not upgrade major versions without regression coverage.

**Source:** [package-lock.json:1](/home/shivam/check_in_app/package-lock.json:1), [package.json:1](/home/shivam/check_in_app/package.json:1), [.npmrc:1](/home/shivam/check_in_app/.npmrc:1)

### 43. Replace the broken README with an accurate operator guide — P2 · Documentation

**Evidence:** The README interleaves create-next-app boilerplate with outdated Stripe setup, advertises unsupported security guarantees, and describes implemented features as future work.

**Improvement:** Document the real architecture, setup, auth/roles, payment confirmation, data model, API contracts, templates, deployment/migrations, backups, incident recovery, and known limitations. Add a license file matching the intended licensing.

**Source:** [README.md:1](/home/shivam/check_in_app/README.md:1)

### 44. Prioritize staff operations and attendee recovery after core fixes — P3 · Product roadmap

**Evidence:** The UI already has many broad features, but their durable workflows and trust boundaries need completion before adding more surface area. The following are product proposals, not confirmed defects.

**Improvement:** Add a purchaser ticket/order page, explicit transfer/refund eligibility, safe invitation management, waitlist/promo workflows backed by the server, scanner event assignment/device status, optional offline reconciliation, and certificate verification links. Validate these against actual organizer needs.

**Source:** [components/TicketActions.tsx:1](/home/shivam/check_in_app/components/TicketActions.tsx:1), [components/QRScanner.tsx:1](/home/shivam/check_in_app/components/QRScanner.tsx:1), [lib/store.tsx:831](/home/shivam/check_in_app/lib/store.tsx:831)

## Suggested delivery order

1. **Recover the deployable source and contain exposure:** restore the correct source tree to Git, address credential exposure, restore server authentication and API authorization, and close payment/check-in bypasses.
2. **Make purchases reliable:** persist purchase and payment state, settle every ticket, enforce inventory, implement real refunds, remove production mocks, and make delivery recoverable.
3. **Make releases repeatable:** fix environment/docs/lint, add high-value regression tests and migrations, protect the release branch, and test rollback/restore.
4. **Improve the experience and scale:** complete shared configuration, add explicit UI states, split the admin/store code, optimize public rendering and data queries, and test accessibility.
5. **Expand features after core acceptance tests pass:** add attendee recovery and staff-operation enhancements based on actual use.

## Evidence limits

The local reproductions establish behavior in this exact source revision and its built-in mock implementation. Real payment capture/reconciliation, database concurrency, browser/device accessibility, production dependency health, third-party credentials, backup restoration, and the current deployed source require separate verification. The credential-like values in the example file were not tested. Dependency version observations are not a CVE audit. This is a comprehensive pass over the visible application surfaces, not a claim that every possible defect has been found.
