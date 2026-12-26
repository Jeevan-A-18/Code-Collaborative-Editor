import crypto from 'crypto';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import File from '../models/Files.js';
import {
  syncMemberRole,
  revokeMemberAccess,
  revokeWorkspaceAccess,
} from '../sockets/collabSocket.js';

export const createWorkspace = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res.status(400).json({ message: 'Workspace name is required' });
    }

    const workspace = await Workspace.create({
      name,
      owner: req.user._id,
      roomId: crypto.randomUUID(),
    });

    res.status(201).json({ workspace });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getWorkspaces = async (req, res) => {
  try {
    const workspaces = await Workspace.find({
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    }).sort({ updatedAt: -1 });

    res.status(200).json({ workspaces });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getWorkspaceById = (req, res) => {
  res.status(200).json({
    workspace: req.workspace,
    userRole: req.userRole,
  });
};

export const deleteWorkspace = async (req, res) => {
  try {
    const workspaceId = req.workspace._id.toString();
    await revokeWorkspaceAccess(workspaceId);
    await File.deleteMany({ workspace: req.workspace._id });
    await req.workspace.deleteOne();
    res.status(200).json({ message: 'Workspace deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addMember = async (req, res) => {
  try {
    const { email, role = 'viewer' } = req.body;

    if (!email) {
      return res.status(400).json({ message: 'Email is required' });
    }
    if (role !== 'editor' && role !== 'viewer') {
      return res.status(400).json({ message: 'Role must be editor or viewer' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const workspace = req.workspace;
    const newUserId = user._id.toString();

    if (workspace.owner.toString() === newUserId) {
      return res.status(400).json({ message: 'Owner is already in the workspace' });
    }

    for (const member of workspace.members) {
      if (member.user.toString() === newUserId) {
        return res.status(409).json({ message: 'User is already a member' });
      }
    }

    workspace.members.push({ user: user._id, role });
    await workspace.save();

    res.status(201).json({ members: workspace.members });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateMemberRole = async (req, res) => {
  try {
    const { role } = req.body;
    const { userId } = req.params;

    if (role !== 'editor' && role !== 'viewer') {
      return res.status(400).json({ message: 'Role must be editor or viewer' });
    }

    const workspace = req.workspace;

    for (const member of workspace.members) {
      if (member.user.toString() === userId) {
        member.role = role;
        await workspace.save();
        syncMemberRole(workspace._id.toString(), userId, role);
        return res.status(200).json({ members: workspace.members });
      }
    }

    res.status(404).json({ message: 'Member not found' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const removeMember = async (req, res) => {
  try {
    const { userId } = req.params;
    const workspace = req.workspace;

    const index = workspace.members.findIndex((m) => m.user.toString() === userId);
    if (index === -1) {
      return res.status(404).json({ message: 'Member not found' });
    }

    workspace.members.splice(index, 1);
    await workspace.save();
    await revokeMemberAccess(workspace._id.toString(), userId);

    res.status(200).json({ message: 'Member removed', members: workspace.members });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};