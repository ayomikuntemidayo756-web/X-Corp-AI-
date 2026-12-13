# Security Specification — X-Corp AI

## 1. Data Invariants
- Every user document under `/users/{userId}` and all subcollections (`settings`, `contacts`, `rules`, `threads`, `logs`) belong strictly to `userId == request.auth.uid`.
- No user can read, list, create, update, or delete another user's profile, contacts, rules, threads, or logs.
- Every document carries an immutable `ownerUid` (or `uid` on `/users/{userId}`) matching `request.auth.uid`.
- Every string field enforces strict `.size()` bounds; every array (`keywords`, `messages`) enforces bounded size limits (`<= 25` keywords, `<= 40` messages).
- Document IDs are validated against `^[a-zA-Z0-9_-]+$` with `size() <= 128`.
- `createdAt` and `updatedAt` timestamps are enforced against `request.time`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read on `/users/uid1` -> `PERMISSION_DENIED`
2. Cross-user read on `/users/uid2/contacts/c1` while signed in as `uid1` -> `PERMISSION_DENIED`
3. Cross-user write creating `/users/uid1/rules/r1` with `ownerUid: "uid2"` -> `PERMISSION_DENIED`
4. Shadow field injection (`isAdmin: true`) on `/users/uid1` create -> `PERMISSION_DENIED`
5. Shadow field injection (`extra: "x"`) on `/users/uid1/settings/bot` update -> `PERMISSION_DENIED`
6. Mutating immutable `ownerUid` on `/users/uid1/contacts/c1` update -> `PERMISSION_DENIED`
7. Mutating immutable `createdAt` on `/users/uid1/rules/r1` update -> `PERMISSION_DENIED`
8. Spoofed timestamp (`createdAt: "2020-01-01"`) instead of `request.time` -> `PERMISSION_DENIED`
9. Oversized string (`systemPrompt` > 2000 chars) on `settings/bot` -> `PERMISSION_DENIED`
10. Oversized array (`keywords.size() > 25`) on `rules` create -> `PERMISSION_DENIED`
11. Poisoned document ID (`../../etc/passwd` or > 128 chars) on `contacts` create -> `PERMISSION_DENIED`
12. Invalid `tone` enum (`"hacker"`) on `settings/bot` -> `PERMISSION_DENIED`
