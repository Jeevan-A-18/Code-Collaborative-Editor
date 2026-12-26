import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import File from '../models/Files.js';
import { getUserRole } from '../middlewares/roleMiddleware.js';

const activeDocs = new Map();
let ioInstance = null;

const getOrLoadDoc = (file) => {
  const fileId = file._id.toString();

  if (activeDocs.has(fileId)) {
    return activeDocs.get(fileId);
  }

  const doc = new Y.Doc();

  if (file.yjsState && file.yjsState.length > 0) {
    Y.applyUpdate(doc, new Uint8Array(file.yjsState));
  } else if (file.content) {
    doc.getText('monaco').insert(0, file.content);
  }

  const entry = { doc, saveTimer: null };
  activeDocs.set(fileId, entry);
  return entry;
};

const saveDocToDB = async (fileId, doc) => {
  const yjsState = Buffer.from(Y.encodeStateAsUpdate(doc));
  const content = doc.getText('monaco').toString();

  await File.findByIdAndUpdate(fileId, { yjsState, content });
};

const scheduleSave = (fileId, entry) => {
  if (entry.saveTimer) {
    clearTimeout(entry.saveTimer);
  }

  entry.saveTimer = setTimeout(async () => {
    try {
      await saveDocToDB(fileId, entry.doc);
      entry.saveTimer = null;
    } catch (error) {
      console.error('Failed to save file:', error.message);
    }
  }, 2000);
};

const cleanupDocIfEmpty = async (fileId, { skipSave = false } = {}) => {
  const room = ioInstance?.sockets.adapter.rooms.get(fileId);
  if (!room || room.size === 0) {
    const entry = activeDocs.get(fileId);
    if (entry) {
      if (entry.saveTimer) clearTimeout(entry.saveTimer);
      if (!skipSave) {
        await saveDocToDB(fileId, entry.doc).catch((err) =>
          console.error('Final save failed:', err.message)
        );
      }
      activeDocs.delete(fileId);
    }
  }
};

const leaveCurrentFile = async (socket, { skipSave = false } = {}) => {
  const fileId = socket.data.fileId;
  if (!fileId) return;

  socket.leave(fileId);
  socket.to(fileId).emit('user-left', {
    userId: socket.user._id,
    username: socket.user.username,
  });

  socket.data.fileId = null;
  socket.data.workspaceId = null;
  socket.data.role = null;

  await cleanupDocIfEmpty(fileId, { skipSave });
};

export const syncMemberRole = (workspaceId, userId, newRole) => {
  if (!ioInstance) return;
  const wsId = workspaceId.toString();
  const targetUserId = userId.toString();

  for (const socket of ioInstance.sockets.sockets.values()) {
    if (socket.data.workspaceId === wsId && socket.data.userId === targetUserId) {
      socket.data.role = newRole;
      socket.emit('role-updated', {
        workspaceId: wsId,
        fileId: socket.data.fileId,
        role: newRole,
      });
    }
  }
};

export const revokeMemberAccess = async (workspaceId, userId) => {
  if (!ioInstance) return;
  const wsId = workspaceId.toString();
  const targetUserId = userId.toString();
  const sockets = [...ioInstance.sockets.sockets.values()];

  for (const socket of sockets) {
    if (socket.data.workspaceId === wsId && socket.data.userId === targetUserId) {
      const fileId = socket.data.fileId;
      await leaveCurrentFile(socket);
      socket.emit('access-revoked', {
        workspaceId: wsId,
        fileId,
        reason: 'Removed from workspace',
      });
    }
  }
};

export const revokeWorkspaceAccess = async (workspaceId) => {
  if (!ioInstance) return;
  const wsId = workspaceId.toString();
  const sockets = [...ioInstance.sockets.sockets.values()];

  for (const socket of sockets) {
    if (socket.data.workspaceId === wsId) {
      const fileId = socket.data.fileId;
      await leaveCurrentFile(socket, { skipSave: true });
      socket.emit('access-revoked', {
        workspaceId: wsId,
        fileId,
        reason: 'Workspace deleted',
      });
    }
  }
};

export const setupSocket = (io) => {
  ioInstance = io;

  io.use(async (socket, next) => {
    try {
      let token = socket.handshake.auth?.token;

      if (!token && socket.handshake.headers?.authorization?.startsWith('Bearer ')) {
        token = socket.handshake.headers.authorization.split(' ')[1];
      }

      if (!token) {
        return next(new Error('Authentication token required'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const userId = decoded.id || decoded.userId || decoded._id;
      const user = await User.findById(userId).select('-password');

      if (!user) {
        return next(new Error('User not found'));
      }

      socket.user = user;
      socket.data.userId = user._id.toString();
      next();
    } catch (error) {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`Connected: ${socket.user.username} (${socket.id})`);

    socket.on('join-file', async ({ fileId }) => {
      try {
        if (!fileId) {
          return socket.emit('error-message', 'fileId is required');
        }

        const file = await File.findById(fileId);
        if (!file) {
          return socket.emit('error-message', 'File not found');
        }

        const workspace = await Workspace.findById(file.workspace);
        if (!workspace) {
          return socket.emit('error-message', 'Workspace not found');
        }

        const role = getUserRole(workspace, socket.user._id);
        if (!role) {
          return socket.emit('error-message', 'Access denied to this workspace');
        }

        await leaveCurrentFile(socket);

        socket.data.fileId = file._id.toString();
        socket.data.workspaceId = workspace._id.toString();
        socket.data.role = role;
        socket.join(socket.data.fileId);

        const entry = getOrLoadDoc(file);

        // Send the full current document to the joining user
        socket.emit('sync-state', {
          fileId: socket.data.fileId,
          role: socket.data.role,
          update: Y.encodeStateAsUpdate(entry.doc),
        });

        socket.to(socket.data.fileId).emit('user-joined', {
          userId: socket.user._id,
          username: socket.user.username,
          role: socket.data.role,
        });
      } catch (error) {
        socket.emit('error-message', 'Failed to join file');
      }
    });

    socket.on('yjs-update', ({ fileId, update }) => {
      if (!fileId || fileId !== socket.data.fileId) {
        return socket.emit('error-message', 'You do not have access to this file');
      }

      if (socket.data.role !== 'owner' && socket.data.role !== 'editor') {
        return socket.emit('error-message', 'Viewers cannot edit this file');
      }

      const entry = activeDocs.get(fileId);
      if (!entry) return;

      const updateBytes = new Uint8Array(update);
      Y.applyUpdate(entry.doc, updateBytes);

      socket.to(fileId).emit('yjs-update', { fileId, update: updateBytes });
      scheduleSave(fileId, entry);
    });

    socket.on('leave-file', () => leaveCurrentFile(socket));

    socket.on('disconnect', async () => {
      await leaveCurrentFile(socket);
      console.log(`Disconnected: ${socket.user.username}`);
    });
  });
};