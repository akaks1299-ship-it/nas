/**
 * Phase 0 Security Test Specification for TeamVault NAS Firestore Rules.
 * Covers the original 12 Dirty Dozen adversarial payloads plus expiry,
 * trash timestamp, external URL, and workspace counter regression cases.
 * This file is a specification only; it does not execute an emulator.
 */

export interface DirtyDozenTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actor: {
    uid: string;
    email: string;
    email_verified: boolean;
    workspaceRole?: 'owner' | 'admin' | 'editor' | 'viewer' | 'none';
  };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOWED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenTestCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on NasNode Create',
    operation: 'create',
    path: '/workspaces/ws_1/nodes/node_spoof',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'node_spoof',
      workspaceId: 'ws_1',
      name: 'fake.pdf',
      type: 'file',
      parentId: 'root',
      createdBy: 'victim_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow Field Injection on Workspace Update',
    operation: 'update',
    path: '/workspaces/ws_1',
    actor: { uid: 'user_owner', email: 'owner@corp.com', email_verified: true, workspaceRole: 'owner' },
    payload: {
      name: 'Renamed Corp',
      isEnterpriseUnlocked: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Self-Assigned Admin Escalation on Invite Join',
    operation: 'create',
    path: '/workspaces/ws_1/members/user_new',
    actor: { uid: 'user_new', email: 'new@corp.com', email_verified: true, workspaceRole: 'none' },
    payload: {
      uid: 'user_new',
      workspaceId: 'ws_1',
      role: 'admin',
      inviteCodeUsed: 'EDITOR_INVITE_CODE',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Role Escalation via Self Profile Update',
    operation: 'update',
    path: '/workspaces/ws_1/members/user_editor',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      role: 'owner',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Viewer Attempting File Upload',
    operation: 'create',
    path: '/workspaces/ws_1/nodes/node_viewer_upload',
    actor: { uid: 'user_viewer', email: 'viewer@corp.com', email_verified: true, workspaceRole: 'viewer' },
    payload: {
      id: 'node_viewer_upload',
      workspaceId: 'ws_1',
      name: 'unauthorized.txt',
      type: 'file',
      parentId: 'root',
      createdBy: 'user_viewer',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Editor Overwriting GitHub Storage Config',
    operation: 'update',
    path: '/workspaces/ws_1/storageConfig/github',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      accessToken: 'ghp_attacker_token_123456',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Cross-User PII Leak',
    operation: 'get',
    path: '/users/victim_uid',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Unverified Admin Email Spoof',
    operation: 'get',
    path: '/users/victim_uid',
    actor: { uid: 'spoof_uid', email: 'akaks1299@gmail.com', email_verified: false, workspaceRole: 'none' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'ID Poisoning on Node Creation',
    operation: 'create',
    path: '/workspaces/ws_1/nodes/invalid id with spaces & symbols!!',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'invalid id with spaces & symbols!!',
      workspaceId: 'ws_1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value Poisoning on Allowed Key (Oversized Name)',
    operation: 'update',
    path: '/workspaces/ws_1/nodes/node_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      name: 'x'.repeat(2000),
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Backdated Client Timestamp Forgery',
    operation: 'create',
    path: '/workspaces/ws_1/nodes/node_time_forge',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'node_time_forge',
      createdAt: '2020-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Collection List Scraping',
    operation: 'list',
    path: '/users',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Expired Invite Code Join',
    operation: 'create',
    path: '/workspaces/ws_1/members/user_new',
    actor: { uid: 'user_new', email: 'new@corp.com', email_verified: true, workspaceRole: 'none' },
    payload: {
      uid: 'user_new',
      workspaceId: 'ws_1',
      role: 'editor',
      inviteCodeUsed: 'EXPIRED_INVITE',
      // Fixture: workspaceInvites/EXPIRED_INVITE.active=true, expiresAt <= request.time.
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Legacy Invite Without Expiry Join',
    operation: 'create',
    path: '/workspaces/ws_1/members/user_new',
    actor: { uid: 'user_new', email: 'new@corp.com', email_verified: true, workspaceRole: 'none' },
    payload: {
      uid: 'user_new',
      workspaceId: 'ws_1',
      role: 'editor',
      inviteCodeUsed: 'LEGACY_INVITE',
      // Fixture: active invite document has no expiresAt field. It must be reissued.
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Invite Creation Without Future Expiry',
    operation: 'create',
    path: '/workspaceInvites/NEW_INVITE',
    actor: { uid: 'user_admin', email: 'admin@corp.com', email_verified: true, workspaceRole: 'admin' },
    payload: {
      code: 'NEW_INVITE',
      workspaceId: 'ws_1',
      role: 'editor',
      active: true,
      expiresAt: '2020-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 16,
    name: 'Expired Share Link Read by Non-Member',
    operation: 'get',
    path: '/workspaces/ws_1/shares/shr_expired',
    actor: { uid: 'user_outsider', email: 'outsider@corp.com', email_verified: true, workspaceRole: 'none' },
    payload: {
      // Fixture: active=true, expiresAt <= request.time.
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 17,
    name: 'Legacy Share Link Without Expiry Read by Non-Member',
    operation: 'get',
    path: '/workspaces/ws_1/shares/shr_legacy',
    actor: { uid: 'user_outsider', email: 'outsider@corp.com', email_verified: true, workspaceRole: 'none' },
    payload: {
      // Fixture: active=true and no expiresAt field (backward-compatible legacy link).
    },
    expected: 'ALLOWED',
  },
  {
    id: 18,
    name: 'Share Link Creation With Past Expiry',
    operation: 'create',
    path: '/workspaces/ws_1/shares/shr_past',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'shr_past',
      workspaceId: 'ws_1',
      nodeId: 'node_1',
      active: true,
      expiresAt: '2020-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 19,
    name: 'Expired Share Link Reactivation Without Extension',
    operation: 'update',
    path: '/workspaces/ws_1/shares/shr_expired',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      active: true,
      // Fixture: existing expiresAt is in the past and is not changed.
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 20,
    name: 'External Link Node With HTTP URL',
    operation: 'create',
    path: '/workspaces/ws_1/nodes/node_http',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'node_http',
      workspaceId: 'ws_1',
      storageProvider: 'external_link',
      externalUrl: 'http://example.com/file.pdf',
      createdBy: 'user_editor',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 21,
    name: 'Share Link With JavaScript URL',
    operation: 'create',
    path: '/workspaces/ws_1/shares/shr_js',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      id: 'shr_js',
      workspaceId: 'ws_1',
      nodeId: 'node_1',
      storageProvider: 'external_link',
      externalUrl: 'javascript:alert(1)',
      active: true,
      expiresAt: '2999-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 22,
    name: 'Trash Node With Forged TrashedAt',
    operation: 'update',
    path: '/workspaces/ws_1/nodes/node_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      isTrashed: true,
      trashedAt: '2020-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 23,
    name: 'Restore Node While Keeping TrashedAt',
    operation: 'update',
    path: '/workspaces/ws_1/nodes/node_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      isTrashed: false,
      trashedAt: '2026-01-01T00:00:00.000Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 24,
    name: 'Editor Workspace Counter Jump',
    operation: 'update',
    path: '/workspaces/ws_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      // Fixture: existing totalFiles=10, totalBytes=1000.
      totalFiles: 110,
      totalBytes: 1000,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 25,
    name: 'Editor Workspace Counter Direction Mismatch',
    operation: 'update',
    path: '/workspaces/ws_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      // Fixture: existing totalFiles=10, totalBytes=1000.
      totalFiles: 11,
      totalBytes: 0,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 26,
    name: 'Editor Workspace Counter Single File Increment',
    operation: 'update',
    path: '/workspaces/ws_1',
    actor: { uid: 'user_editor', email: 'editor@corp.com', email_verified: true, workspaceRole: 'editor' },
    payload: {
      // Fixture: existing totalFiles=10, totalBytes=1000.
      totalFiles: 11,
      totalBytes: 2000,
    },
    expected: 'ALLOWED',
  },
];
