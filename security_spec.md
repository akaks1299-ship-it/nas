# TeamVault NAS — Security Specification (Phase 0)

## 1. Data Invariants

1. **Master Gate & Workspace Isolation**: Every subcollection under `/workspaces/{workspaceId}` (`members`, `storageConfig`, `nodes`, `blobs`, `comments`, `activities`) derives authorization synchronously from `/workspaces/{workspaceId}/members/{request.auth.uid}`. Removing a member revokes all read/write access instantaneously.
2. **PII Isolation**: User email addresses are stored exclusively inside `/users/{userId}` and readable only by `isOwner(userId)` or `isAppAdmin()`. Shared workspace member documents contain zero PII (`displayName`, `photoURL`, `department`, `role` only).
3. **No Self-Assigned Privilege Escalation**: Users cannot assign themselves `'owner'` or `'admin'` when joining a workspace via invite code; the role MUST match the active `workspaceInvites/{inviteCode}` document and cannot equal `'owner'`. Members cannot modify their own `role` field.
4. **Tiered Role Separation**:
   - `owner` / `admin`: Manage workspace settings, GitHub storage config, invites, member roles, and delete any file.
   - `editor`: Upload/create/rename/move/star/trash files and create share links; cannot overwrite GitHub storage config or change member roles.
   - `viewer`: Read/download files and post comments only; cannot upload, edit, trash, or delete files.
5. **Atomicity Guarantee**:
   - Creating a workspace requires atomic batch creation of the owner's `/workspaces/{workspaceId}/members/{uid}` document (`existsAfter`).
   - Creating a `/users/{uid}/memberships/{workspaceId}` pointer requires atomic existence of `/workspaces/{workspaceId}/members/{uid}` (`existsAfter`).
   - Creating an inline file blob requires atomic existence of its parent metadata node (`existsAfter`).
6. **Temporal Integrity & Immutability**: All `createdAt` / `updatedAt` timestamps must equal `request.time`. Ownership and parent pointers (`ownerId`, `createdBy`, `workspaceId`, `createdAt`) are strictly immutable after creation.
7. **Verified Identity**: All authenticated writes require `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Identity Spoofing on Node Creation**: Editor attempts to create a `NasNode` with `createdBy: "victim-uid"` instead of `request.auth.uid`. -> `PERMISSION_DENIED`.
2. **Shadow Field Injection on Workspace Update**: Admin updates workspace name while injecting ghost field `isEnterpriseUnlocked: true`. -> `PERMISSION_DENIED` (blocked by `hasOnly` and `isValidWorkspace`).
3. **Self-Assigned Admin Escalation on Join**: User joins via an `'editor'` invite code but sends `role: "admin"` in `WorkspaceMember` payload. -> `PERMISSION_DENIED`.
4. **Role Escalation via Profile Update**: Regular editor updates their `WorkspaceMember` doc attempting to change `role: "owner"`. -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['displayName', 'photoURL', 'department', 'updatedAt'])`).
5. **Viewer File Upload**: User with `role: "viewer"` attempts to create a `NasNode` in `/workspaces/{wsId}/nodes/{nodeId}`. -> `PERMISSION_DENIED`.
6. **Editor Overwriting GitHub Token**: User with `role: "editor"` attempts to update `/workspaces/{wsId}/storageConfig/github`. -> `PERMISSION_DENIED`.
7. **Cross-User PII Leak**: Authenticated non-admin user attempts `get` on `/users/{otherUid}`. -> `PERMISSION_DENIED`.
8. **Unverified Admin Email Spoof**: Request with `email: "akaks1299@gmail.com"` and `email_verified: false` attempts admin access. -> `PERMISSION_DENIED`.
9. **ID Poisoning / Resource Exhaustion**: Attacker creates a node with 200-char invalid ID containing spaces/symbols (`"../hack!!..."`). -> `PERMISSION_DENIED` (`isValidId`).
10. **Value Poisoning on Allowed Key**: Editor updates `name` on a `NasNode` with a 10KB string or boolean `true`. -> `PERMISSION_DENIED` (`isValidNasNode`).
11. **Backdated Timestamp Forge**: Editor creates a `NasNode` with client timestamp `createdAt: 2020-01-01T00:00:00Z` instead of `request.time`. -> `PERMISSION_DENIED`.
12. **Blanket Collection Scraping**: Authenticated user attempts unfiltered `list` on `/workspaces`, `/users`, or `/workspaceInvites`. -> `PERMISSION_DENIED`.
