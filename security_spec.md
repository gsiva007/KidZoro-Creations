# Security Specification — KidZoro Creations Firestore Rules

## 1. Data Invariants
1. Every `project`, `scene`, `export`, and `preference` document belongs to exactly one authenticated, email-verified `ownerId` matching `request.auth.uid`.
2. `scenes` and `exports` cannot exist without a valid parent `projects/{projectId}` document owned by `request.auth.uid`.
3. `ownerId`, `projectId`, and `createdAt` are immutable after creation.
4. `createdAt` and `updatedAt` must equal `request.time`.
5. No video binaries or base64 payloads are stored in Firestore; every string and list field has strict upper size bounds.
6. Users can only list their own projects (`resource.data.ownerId == request.auth.uid`) and never read another user's projects, scenes, exports, or preferences.

## 2. Dirty Dozen Negative Test Payloads
1. Unauthenticated write to `/projects/p1` -> `PERMISSION_DENIED`.
2. Unverified email (`email_verified: false`) create on `/projects/p1` -> `PERMISSION_DENIED`.
3. Identity spoofing: User A sets `ownerId: "userB"` on create -> `PERMISSION_DENIED`.
4. Shadow field injection: Adding `isAdmin: true` or `extraField: "x"` on create -> `PERMISSION_DENIED`.
5. ID poisoning: Writing to `/projects/bad$id/with/slash` or 200-char ID -> `PERMISSION_DENIED`.
6. Timestamp tampering: Passing client timestamp instead of `request.time` -> `PERMISSION_DENIED`.
7. Cross-tenant read: User B reading `/projects/userA_project` -> `PERMISSION_DENIED`.
8. Blanket list query without owner filter -> `PERMISSION_DENIED`.
9. Orphaned scene create: Writing `/projects/nonexistent/scenes/s1` -> `PERMISSION_DENIED`.
10. Immutable field mutation: Changing `ownerId` or `createdAt` on project update -> `PERMISSION_DENIED`.
11. Oversized payload: `editedScript` > 40,000 chars or `timelineOrder` > 30 items -> `PERMISSION_DENIED`.
12. Value poisoning on update: Changing `sceneCount` to `"twelve"` or `status` to `"hacked"` -> `PERMISSION_DENIED`.
