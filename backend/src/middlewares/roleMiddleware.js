import Workspace from '../models/Workspace.js';
import File from '../models/Files.js';


export const getUserRole = (workspace, userId) => {
  const id = userId.toString();

  if (workspace.owner.toString() === id) {
    return 'owner';
  }

  for (const member of workspace.members || []) {
    if (member.user.toString() === id) {
      return member.role;
    }
  }

  return null;
};


export const checkWorkspaceRole = (allowedRoles) => {
  return async (req, res, next) => {
    try {
      const workspaceId =
        req.params.workspaceId || req.params.id || (req.body && req.body.workspaceId);

      if (!workspaceId) {
        return res.status(400).json({ message: 'workspaceId is required' });
      }

      const workspace = await Workspace.findById(workspaceId);
      if (!workspace) {
        return res.status(404).json({ message: 'Workspace not found' });
      }

      const role = getUserRole(workspace, req.user._id);
      if (!role || !allowedRoles.includes(role)) {
        return res.status(403).json({ message: 'Access denied' });
      }

      req.workspace = workspace;
      req.userRole = role;
      next();
    } catch (error) {
      res.status(400).json({ message: 'Invalid workspace ID' });
    }
  };
};


export const checkFileRole = (allowedRoles) => {
  return async (req, res, next) => {
    try {
      const file = await File.findById(req.params.id);
      if (!file) {
        return res.status(404).json({ message: 'File not found' });
      }

      const workspace = await Workspace.findById(file.workspace);
      if (!workspace) {
        return res.status(404).json({ message: 'Workspace not found' });
      }

      const role = getUserRole(workspace, req.user._id);
      if (!role || !allowedRoles.includes(role)) {
        return res.status(403).json({ message: 'Access denied' });
      }

      req.file = file;
      req.workspace = workspace;
      req.userRole = role;
      next();
    } catch (error) {
      res.status(400).json({ message: 'Invalid file ID' });
    }
  };
};