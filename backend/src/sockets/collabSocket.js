import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import User from '../models/User.js';
import Workspace from '../models/Workspace.js';
import File from '../models/Files.js';
import { getUserRole } from '../middlewares/roleMiddleware.js';


const activeDocs = new Map();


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

export const setupSocket = (io) => {
  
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
      next();
    } catch (error) {
      next(new Error('Invalid or expired token'));
    }
  });

  
  io.on('connection', (socket) => {
    console.log(`Connected: ${socket.user.username} (${socket.id})`);

    let currentFileId = null;
    let currentRole = null;

    const leaveCurrentFile = async () => {
      if (!currentFileId) return;

      const fileId = currentFileId;
      socket.leave(fileId);
      socket.to(fileId).emit('user-left', {
        userId: socket.user._id,
        username: socket.user.username,
      });

      currentFileId = null;
      currentRole = null;

      
      const room = io.sockets.adapter.rooms.get(fileId);
      if (!room || room.size === 0) {
        const entry = activeDocs.get(fileId);
        if (entry) {
          if (entry.saveTimer) clearTimeout(entry.saveTimer);
          await saveDocToDB(fileId, entry.doc).catch((err) =>
            console.error('Final save failed:', err.message)
          );
          activeDocs.delete(fileId);
        }
      }
    };

    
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

        await leaveCurrentFile();

        currentFileId = file._id.toString();
        currentRole = role;
        socket.join(currentFileId);

        const entry = getOrLoadDoc(file);

        // Send the full current document to the joining user
        socket.emit('sync-state', {
          fileId: currentFileId,
          role: currentRole,
          update: Y.encodeStateAsUpdate(entry.doc),
        });

        socket.to(currentFileId).emit('user-joined', {
          userId: socket.user._id,
          username: socket.user.username,
          role: currentRole,
        });
      } catch (error) {
        socket.emit('error-message', 'Failed to join file');
      }
    });

    
    socket.on('yjs-update', ({ fileId, update }) => {
      if (!fileId || fileId !== currentFileId) return;

      if (currentRole !== 'owner' && currentRole !== 'editor') {
        return socket.emit('error-message', 'Viewers cannot edit this file');
      }

      const entry = activeDocs.get(fileId);
      if (!entry) return;

      const updateBytes = new Uint8Array(update);
      Y.applyUpdate(entry.doc, updateBytes);

      socket.to(fileId).emit('yjs-update', { fileId, update: updateBytes });
      scheduleSave(fileId, entry);
    });

    socket.on('leave-file', leaveCurrentFile);

    socket.on('disconnect', async () => {
      await leaveCurrentFile();
      console.log(`Disconnected: ${socket.user.username}`);
    });
  });
};