import express from 'express';
import {
  createWorkspace,
  getWorkspaces,
  getWorkspaceById,
  deleteWorkspace,
  addMember,
  updateMemberRole,
  removeMember,
} from '../controllers/workspaceController.js';
import { protect } from '../middlewares/authmiddleware.js';
import { checkWorkspaceRole } from '../middlewares/roleMiddleware.js';

const router = express.Router();

router.use(protect);

router.post('/', createWorkspace);
router.get('/', getWorkspaces);
router.get('/:id', checkWorkspaceRole(['owner', 'editor', 'viewer']), getWorkspaceById);
router.delete('/:id', checkWorkspaceRole(['owner']), deleteWorkspace);

// Member management (owner only)
router.post('/:id/members', checkWorkspaceRole(['owner']), addMember);
router.patch('/:id/members/:userId', checkWorkspaceRole(['owner']), updateMemberRole);
router.delete('/:id/members/:userId', checkWorkspaceRole(['owner']), removeMember);

export default router;