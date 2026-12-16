/**
 * Phase 0 Security Test Specification for TeamVault NAS Firestore Rules.
 * Covers all 12 Dirty Dozen adversarial payloads against firestore.rules.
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
  expected: 'PERMISSION_DENIED';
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
];
