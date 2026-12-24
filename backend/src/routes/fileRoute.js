import express from 'express';
import {
  createFile,
  getWorkspaceFiles,
  getFileById,
  updateFile,
  moveFile,
  deleteFile,
} from '../controllers/fileController.js';
import { protect } from '../middlewares/authmiddleware.js';
import { checkWorkspaceRole, checkFileRole } from '../middlewares/roleMiddleware.js';

const router = express.Router();

router.use(protect);

router.post('/', checkWorkspaceRole(['owner', 'editor']), createFile);
router.get('/workspace/:workspaceId', checkWorkspaceRole(['owner', 'editor', 'viewer']), getWorkspaceFiles);

router.get('/:id', checkFileRole(['owner', 'editor', 'viewer']), getFileById);
router.put('/:id', checkFileRole(['owner', 'editor']), updateFile);
router.patch('/:id/move', checkFileRole(['owner', 'editor']), moveFile);
router.delete('/:id', checkFileRole(['owner', 'editor']), deleteFile);

export default router;