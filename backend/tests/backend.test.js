import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import * as Y from 'yjs';

const PORT = 5050;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const RUN_ID = Date.now(); // Unique emails/usernames so repeated runs never collide

// Adjust these if any route path in your src/routes/ differs
const ROUTES = {
  health: '/health',
  register: '/api/auth/register',
  login: '/api/auth/login',
  workspaces: '/api/workspaces',
  members: (wsId) => `/api/workspaces/${wsId}/members`,
  memberRole: (wsId, userId) => `/api/workspaces/${wsId}/members/${userId}`,
  files: '/api/files',
  fileById: (fileId) => `/api/files/${fileId}`,
};

let serverProcess;
let serverLogs = '';

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function waitForEvent(socket, eventName, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for socket event "${eventName}"`)),
      timeoutMs
    );
    socket.once(eventName, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function waitForServerReady(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}${ROUTES.health}`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server failed to boot within ${timeoutMs}ms.\nLogs:\n${serverLogs}`);
}

describe('Collaborative Code Editor Backend E2E', () => {
  const ownerCreds = {
    username: `owner_${RUN_ID}`,
    email: `owner_${RUN_ID}@test.com`,
    password: 'Password123!',
  };
  const memberCreds = {
    username: `member_${RUN_ID}`,
    email: `member_${RUN_ID}@test.com`,
    password: 'Password123!',
  };

  let ownerToken;
  let memberToken;
  let memberId;
  let workspaceId;
  let fileId;
  const activeSockets = [];

  before(async () => {
    serverProcess = spawn(process.execPath, ['src/server.js'], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverProcess.stdout.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });
    serverProcess.stderr.on('data', (chunk) => {
      serverLogs += chunk.toString();
    });

    await waitForServerReady();
  });

  after(() => {
    for (const socket of activeSockets) {
      if (socket.connected) socket.disconnect();
    }
    if (serverProcess && !serverProcess.killed) {
      serverProcess.kill('SIGTERM');
    }
  });

  it('GET /health returns 200 OK', async () => {
    const res = await api(ROUTES.health);
    assert.equal(res.status, 200);
  });

  it('registers and logs in two users with valid JWTs', async () => {
    const regOwner = await api(ROUTES.register, { method: 'POST', body: ownerCreds });
    assert.ok([200, 201].includes(regOwner.status), `Owner register failed: ${JSON.stringify(regOwner.data)}`);

    const regMember = await api(ROUTES.register, { method: 'POST', body: memberCreds });
    assert.ok([200, 201].includes(regMember.status), `Member register failed: ${JSON.stringify(regMember.data)}`);

    const loginOwner = await api(ROUTES.login, {
      method: 'POST',
      body: { email: ownerCreds.email, password: ownerCreds.password },
    });
    assert.equal(loginOwner.status, 200);
    ownerToken = loginOwner.data?.token;
    assert.ok(ownerToken, 'Missing owner JWT token');

    const loginMember = await api(ROUTES.login, {
      method: 'POST',
      body: { email: memberCreds.email, password: memberCreds.password },
    });
    assert.equal(loginMember.status, 200);
    memberToken = loginMember.data?.token;
    memberId =
      loginMember.data?.user?._id ??
      loginMember.data?.user?.id ??
      regMember.data?.user?._id ??
      regMember.data?.user?.id;

    assert.ok(memberToken, 'Missing member JWT token');
    assert.ok(memberId, 'Missing member user ID from register/login response');
  });

  it('creates a workspace and a file as owner', async () => {
    const wsRes = await api(ROUTES.workspaces, {
      method: 'POST',
      token: ownerToken,
      body: { name: `CI Workspace ${RUN_ID}` },
    });
    assert.ok([200, 201].includes(wsRes.status), `Workspace create failed: ${JSON.stringify(wsRes.data)}`);
    workspaceId = wsRes.data?.workspace?._id ?? wsRes.data?._id ?? wsRes.data?.id;
    assert.ok(workspaceId, 'Missing workspaceId');

    const fileRes = await api(ROUTES.files, {
      method: 'POST',
      token: ownerToken,
      body: { name: 'index.js', language: 'javascript', workspaceId },
    });
    assert.ok([200, 201].includes(fileRes.status), `File create failed: ${JSON.stringify(fileRes.data)}`);
    fileId = fileRes.data?.file?._id ?? fileRes.data?._id ?? fileRes.data?.id;
    assert.ok(fileId, 'Missing fileId');
  });

  it('invites a viewer and blocks viewer REST edits with 403', async () => {
    const inviteRes = await api(ROUTES.members(workspaceId), {
      method: 'POST',
      token: ownerToken,
      body: { email: memberCreds.email, role: 'viewer' },
    });
    assert.ok([200, 201].includes(inviteRes.status), `Invite failed: ${JSON.stringify(inviteRes.data)}`);

    const forbiddenEdit = await api(ROUTES.fileById(fileId), {
      method: 'PUT',
      token: memberToken,
      body: { content: 'hacked by viewer' },
    });
    assert.equal(forbiddenEdit.status, 403, `Expected 403 for viewer PUT, got ${forbiddenEdit.status}`);
  });

  it('syncs Yjs edits from owner and blocks viewer edits over Socket.io', async () => {
    const ownerSocket = io(BASE_URL, { auth: { token: ownerToken }, transports: ['websocket'] });
    const viewerSocket = io(BASE_URL, { auth: { token: memberToken }, transports: ['websocket'] });
    activeSockets.push(ownerSocket, viewerSocket);

    await Promise.all([
      waitForEvent(ownerSocket, 'connect'),
      waitForEvent(viewerSocket, 'connect'),
    ]);

    const ownerSyncPromise = waitForEvent(ownerSocket, 'sync-state');
    const viewerSyncPromise = waitForEvent(viewerSocket, 'sync-state');

    ownerSocket.emit('join-file', { fileId });
    viewerSocket.emit('join-file', { fileId });

    const [ownerSync, viewerSync] = await Promise.all([ownerSyncPromise, viewerSyncPromise]);
    assert.equal(ownerSync.role, 'owner');
    assert.equal(viewerSync.role, 'viewer');

    // 1. Viewer edit should be rejected by server RBAC
    const viewerDoc = new Y.Doc();
    if (viewerSync.update) Y.applyUpdate(viewerDoc, new Uint8Array(viewerSync.update));
    viewerDoc.getText('content').insert(0, 'illegal edit');

    const errorPromise = waitForEvent(viewerSocket, 'error-message');
    viewerSocket.emit('yjs-update', { fileId, update: Y.encodeStateAsUpdate(viewerDoc) });
    const errMsg = await errorPromise;
    assert.ok(errMsg, 'Expected error-message when viewer sends yjs-update');

    // 2. Owner edit should broadcast to viewer and merge via Yjs
    const ownerDoc = new Y.Doc();
    if (ownerSync.update) Y.applyUpdate(ownerDoc, new Uint8Array(ownerSync.update));

    const peerUpdatePromise = waitForEvent(viewerSocket, 'yjs-update');
    ownerDoc.on('update', (delta) => {
      ownerSocket.emit('yjs-update', { fileId, update: delta });
    });
    ownerDoc.getText('content').insert(0, 'console.log("CI works");');

    const peerPayload = await peerUpdatePromise;
    const syncedDoc = new Y.Doc();
    Y.applyUpdate(syncedDoc, new Uint8Array(peerPayload.update ?? peerPayload));
    assert.equal(syncedDoc.getText('content').toString(), 'console.log("CI works");');
  });

  it('promotes viewer to editor and allows REST updates', async () => {
    const promoteRes = await api(ROUTES.memberRole(workspaceId, memberId), {
      method: 'PATCH',
      token: ownerToken,
      body: { role: 'editor' },
    });
    assert.equal(promoteRes.status, 200, `Promote failed: ${JSON.stringify(promoteRes.data)}`);

    const allowedEdit = await api(ROUTES.fileById(fileId), {
      method: 'PUT',
      token: memberToken,
      body: { content: 'console.log("editor updated");' },
    });
    assert.equal(allowedEdit.status, 200, `Expected 200 for editor PUT, got ${allowedEdit.status}`);
  });

  it('enforces live Socket.io role demotion and member removal without reconnect', async () => {
    const ownerSocket = io(BASE_URL, { auth: { token: ownerToken }, transports: ['websocket'] });
    const memberSocket = io(BASE_URL, { auth: { token: memberToken }, transports: ['websocket'] });
    activeSockets.push(ownerSocket, memberSocket);

    await Promise.all([
      waitForEvent(ownerSocket, 'connect'),
      waitForEvent(memberSocket, 'connect'),
    ]);

    const ownerSyncPromise = waitForEvent(ownerSocket, 'sync-state');
    const memberSyncPromise = waitForEvent(memberSocket, 'sync-state');

    ownerSocket.emit('join-file', { fileId });
    memberSocket.emit('join-file', { fileId });

    const [ownerSync, memberSync] = await Promise.all([ownerSyncPromise, memberSyncPromise]);
    assert.equal(ownerSync.role, 'owner');
    assert.equal(memberSync.role, 'editor');

    // 1. As an editor, member's live Yjs edit should broadcast to owner
    const memberDoc = new Y.Doc();
    if (memberSync.update) Y.applyUpdate(memberDoc, new Uint8Array(memberSync.update));

    const ownerReceivesEdit = waitForEvent(ownerSocket, 'yjs-update');
    memberDoc.getText('monaco').insert(0, '// editor live edit\n');
    memberSocket.emit('yjs-update', { fileId, update: Y.encodeStateAsUpdate(memberDoc) });

    const broadcastPayload = await ownerReceivesEdit;
    const syncedDoc = new Y.Doc();
    Y.applyUpdate(syncedDoc, new Uint8Array(broadcastPayload.update ?? broadcastPayload));
    assert.ok(
      syncedDoc.getText('monaco').toString().includes('// editor live edit'),
      'Expected owner to receive editor live Yjs update'
    );

    // 2. Live demotion (editor -> viewer): socket receives role-updated and edits are blocked immediately
    const roleUpdatedPromise = waitForEvent(memberSocket, 'role-updated');
    const demoteRes = await api(ROUTES.memberRole(workspaceId, memberId), {
      method: 'PATCH',
      token: ownerToken,
      body: { role: 'viewer' },
    });
    assert.equal(demoteRes.status, 200, `Demote failed: ${JSON.stringify(demoteRes.data)}`);

    const roleEvent = await roleUpdatedPromise;
    assert.equal(roleEvent.workspaceId, workspaceId);
    assert.equal(roleEvent.fileId, fileId);
    assert.equal(roleEvent.role, 'viewer');

    memberDoc.getText('monaco').insert(0, '// illegal after demote\n');
    const demoteErrPromise = waitForEvent(memberSocket, 'error-message');
    memberSocket.emit('yjs-update', { fileId, update: Y.encodeStateAsUpdate(memberDoc) });
    const demoteErr = await demoteErrPromise;
    assert.equal(demoteErr, 'Viewers cannot edit this file');

    // 3. Live member removal: socket receives access-revoked, edits are blocked, and broadcasts stop
    const revokedPromise = waitForEvent(memberSocket, 'access-revoked');
    const removeRes = await api(ROUTES.memberRole(workspaceId, memberId), {
      method: 'DELETE',
      token: ownerToken,
    });
    assert.equal(removeRes.status, 200, `Remove member failed: ${JSON.stringify(removeRes.data)}`);

    const revokedEvent = await revokedPromise;
    assert.equal(revokedEvent.workspaceId, workspaceId);
    assert.equal(revokedEvent.fileId, fileId);
    assert.equal(revokedEvent.reason, 'Removed from workspace');

    memberDoc.getText('monaco').insert(0, '// illegal after removal\n');
    const removedErrPromise = waitForEvent(memberSocket, 'error-message');
    memberSocket.emit('yjs-update', { fileId, update: Y.encodeStateAsUpdate(memberDoc) });
    const removedErr = await removedErrPromise;
    assert.equal(removedErr, 'You do not have access to this file');

    // Confirm removed member no longer receives live edits from owner
    let receivedLeakedUpdate = false;
    const onLeakedUpdate = () => {
      receivedLeakedUpdate = true;
    };
    memberSocket.on('yjs-update', onLeakedUpdate);

    const ownerDoc = new Y.Doc();
    if (ownerSync.update) Y.applyUpdate(ownerDoc, new Uint8Array(ownerSync.update));
    ownerDoc.getText('monaco').insert(0, '// private owner edit\n');
    ownerSocket.emit('yjs-update', { fileId, update: Y.encodeStateAsUpdate(ownerDoc) });

    await new Promise((r) => setTimeout(r, 300));
    memberSocket.off('yjs-update', onLeakedUpdate);
    assert.equal(receivedLeakedUpdate, false, 'Removed member should not receive live yjs-update broadcasts');

    // Confirm removed member cannot re-join the file
    const rejoinErrPromise = waitForEvent(memberSocket, 'error-message');
    memberSocket.emit('join-file', { fileId });
    const rejoinErr = await rejoinErrPromise;
    assert.equal(rejoinErr, 'Access denied to this workspace');
  });
});