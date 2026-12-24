import File from '../models/Files.js';
import Workspace from '../models/Workspace.js';
import { getUserRole } from '../middlewares/roleMiddleware.js';


export const createFile = async (req, res) => {
  try {
    const { name, content = '', language = 'javascript' } = req.body;

    if (!name) {
      return res.status(400).json({ message: 'File name is required' });
    }

    const file = await File.create({
      name,
      content,
      language,
      workspace: req.workspace._id,
    });

    res.status(201).json({ file });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'File name already exists in this workspace' });
    }
    res.status(500).json({ message: error.message });
  }
};


export const getWorkspaceFiles = async (req, res) => {
  try {
    const files = await File.find({ workspace: req.workspace._id }).sort({ name: 1 });
    res.status(200).json({ files });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};


export const getFileById = (req, res) => {
  res.status(200).json({ file: req.file });
};


export const updateFile = async (req, res) => {
  try {
    const { name, content, language } = req.body;

    if (name !== undefined) req.file.name = name;
    if (content !== undefined) req.file.content = content;
    if (language !== undefined) req.file.language = language;

    await req.file.save();
    res.status(200).json({ file: req.file });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'File name already exists in this workspace' });
    }
    res.status(500).json({ message: error.message });
  }
};


export const moveFile = async (req, res) => {
  try {
    const { targetWorkspaceId } = req.body;
    if (!targetWorkspaceId) {
      return res.status(400).json({ message: 'targetWorkspaceId is required' });
    }

    const targetWorkspace = await Workspace.findById(targetWorkspaceId);
    if (!targetWorkspace) {
      return res.status(404).json({ message: 'Target workspace not found' });
    }

    if (req.file.workspace.toString() === targetWorkspace._id.toString()) {
      return res.status(400).json({ message: 'File is already in this workspace' });
    }

    const targetRole = getUserRole(targetWorkspace, req.user._id);
    if (targetRole !== 'owner' && targetRole !== 'editor') {
      return res.status(403).json({ message: 'Access denied in target workspace' });
    }

    req.file.workspace = targetWorkspace._id;
    await req.file.save();

    res.status(200).json({ file: req.file });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'File name already exists in target workspace' });
    }
    res.status(500).json({ message: error.message });
  }
};


export const deleteFile = async (req, res) => {
  try {
    await req.file.deleteOne();
    res.status(200).json({ message: 'File deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};