# Authorization

`ADMIN_ROLES`, `ORGANIZER_ROLES`, and `CHECKIN_ROLES` define role groups. `hasEventAccess()` grants Admin global access and checks `assignedEventIds` for Organizer/Scanner. `authorizeTicketAccess()` allows a valid ticket token, the owning user, or an organizer/admin with event access.

Clerk is the role authority: an active organization role takes precedence; otherwise the app uses `User.publicMetadata.role`. Supabase's `User` record mirrors Clerk through login sync and webhooks. Editing only the database role does not grant dashboard access and can be overwritten by the next sync. Assign roles through the Team interface, which updates Clerk metadata and the database mirror immediately. The restricted page rechecks the role on refresh and redirects authorized users to their dashboard.

Authorization must be evaluated at every API route. Middleware redirects page requests but deliberately passes `/api` through. Potential bypasses must be tested against direct route calls, especially public-ish email, payment, ticket artifact, transfer, promo validation, analytics, and webhook paths.
