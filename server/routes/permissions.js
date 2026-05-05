const express = require('express');
const router = express.Router();
const DatabaseWrapper = require('../db');
const { getRequestUsername } = require('../utils/request-user');
const { normalizeRole, canManagePermissions, canAssignRole, canRemoveMember } = require('../utils/table-rbac');

const db = new DatabaseWrapper();

const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
  fn(...args, (err, res) => {
    if (err) reject(err);
    else resolve(res);
  });
});

async function getActorRole(tableId, username) {
  if (username === 'admin') return 'owner';
  return await runAsync(db.getTableRole.bind(db), tableId, username);
}

function defaultRolePolicy(role) {
  if (role === 'editor') {
    return {
      record: { canCreate: true, canDelete: true, scope: 'all' },
      fields: { mode: 'all', visibleColumnIds: null, editableColumnIds: null },
    };
  }
  if (role === 'reader') {
    return {
      record: { canCreate: false, canDelete: false, scope: 'all' },
      fields: { mode: 'all', visibleColumnIds: null, editableColumnIds: null },
    };
  }
  return null;
}

async function getEffectivePolicy(tableId, role) {
  if (role !== 'editor' && role !== 'reader') return null;
  const stored = await runAsync(db.getRolePolicy.bind(db), tableId, role);
  return stored?.policy || defaultRolePolicy(role);
}

function normalizePolicy(role, policy) {
  const base = defaultRolePolicy(role);
  if (!base) return null;
  const p = policy && typeof policy === 'object' ? policy : {};

  const record = p.record && typeof p.record === 'object' ? p.record : {};
  const fields = p.fields && typeof p.fields === 'object' ? p.fields : {};

  const scope = (record.scope === 'own' || record.scope === 'all') ? record.scope : base.record.scope;
  const canCreate = typeof record.canCreate === 'boolean' ? record.canCreate : base.record.canCreate;
  const canDelete = typeof record.canDelete === 'boolean' ? record.canDelete : base.record.canDelete;

  const mode = (fields.mode === 'custom' || fields.mode === 'all') ? fields.mode : base.fields.mode;
  const visibleColumnIds = Array.isArray(fields.visibleColumnIds) ? fields.visibleColumnIds.map(String) : null;
  const editableColumnIds = Array.isArray(fields.editableColumnIds) ? fields.editableColumnIds.map(String) : null;

  return {
    record: { canCreate, canDelete, scope },
    fields: { mode, visibleColumnIds, editableColumnIds },
  };
}

router.get('/:tableId/permissions', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  try {
    const actorRole = await getActorRole(tableId, actor);
    if (!canManagePermissions(actorRole)) return res.status(403).json({ error: 'FORBIDDEN' });
    const members = await runAsync(db.getTableMembers.bind(db), tableId);
    return res.json({ tableId, actor: { username: actor, role: actorRole }, members });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to get permissions' });
  }
});

router.post('/:tableId/permissions/members', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  const targetUsername = String(req.body?.username || '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  const desiredRole = normalizeRole(req.body?.role);
  if (!targetUsername) return res.status(400).json({ error: 'username_required' });
  if (!desiredRole) return res.status(400).json({ error: 'invalid_role' });

  try {
    const actorRole = await getActorRole(tableId, actor);
    if (!canAssignRole(actorRole, desiredRole)) return res.status(403).json({ error: 'FORBIDDEN' });
    const saved = await runAsync(db.upsertTableMember.bind(db), tableId, targetUsername, desiredRole);
    return res.status(201).json({ message: 'member_saved', member: saved });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to save member' });
  }
});

router.delete('/:tableId/permissions/members/:username', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  const targetUsername = String(req.params.username || '').trim();
  if (!targetUsername) return res.status(400).json({ error: 'username_required' });

  try {
    const actorRole = await getActorRole(tableId, actor);
    const targetRole = await runAsync(db.getTableRole.bind(db), tableId, targetUsername);
    if (!targetRole) return res.status(404).json({ error: 'member_not_found' });
    if (!canRemoveMember(actorRole, targetRole)) return res.status(403).json({ error: 'FORBIDDEN' });
    await runAsync(db.deleteTableMember.bind(db), tableId, targetUsername);
    return res.json({ message: 'member_deleted' });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to delete member' });
  }
});

router.get('/:tableId/permissions/policies', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  try {
    const actorRole = await getActorRole(tableId, actor);
    if (!canManagePermissions(actorRole)) return res.status(403).json({ error: 'FORBIDDEN' });

    const editor = await runAsync(db.getRolePolicy.bind(db), tableId, 'editor');
    const reader = await runAsync(db.getRolePolicy.bind(db), tableId, 'reader');
    return res.json({
      tableId,
      policies: {
        editor: editor?.policy || defaultRolePolicy('editor'),
        reader: reader?.policy || defaultRolePolicy('reader'),
      },
      updated_at: {
        editor: editor?.updated_at || null,
        reader: reader?.updated_at || null,
      },
    });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to get policies' });
  }
});

router.get('/:tableId/permissions/effective', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });
  try {
    const actorRole = await getActorRole(tableId, actor);
    if (!actorRole) return res.status(403).json({ error: 'FORBIDDEN', reason: 'NO_MEMBERSHIP' });
    const policy = await (async () => {
      if (actorRole === 'editor' || actorRole === 'reader') return await getEffectivePolicy(tableId, actorRole);
      return null;
    })();
    return res.json({ tableId, actor: { username: actor, role: actorRole }, policy });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to get effective policy' });
  }
});

router.put('/:tableId/permissions/policies/:role', async (req, res) => {
  const { tableId, role } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  const normalizedRole = normalizeRole(role);
  if (normalizedRole !== 'editor' && normalizedRole !== 'reader') {
    return res.status(400).json({ error: 'invalid_role' });
  }
  const normalized = normalizePolicy(normalizedRole, req.body?.policy);
  if (!normalized) return res.status(400).json({ error: 'invalid_policy' });

  try {
    const actorRole = await getActorRole(tableId, actor);
    if (!canManagePermissions(actorRole)) return res.status(403).json({ error: 'FORBIDDEN' });
    const saved = await runAsync(db.upsertRolePolicy.bind(db), tableId, normalizedRole, normalized);
    return res.json({ message: 'policy_saved', role: normalizedRole, policy: saved?.policy || normalized });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to save policy' });
  }
});

module.exports = router;
