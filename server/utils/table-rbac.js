const ROLE_RANK = {
  owner: 4,
  manager: 3,
  editor: 2,
  reader: 1,
};

function normalizeRole(role) {
  if (!role) return null;
  const r = String(role).toLowerCase().trim();
  return ROLE_RANK[r] ? r : null;
}

function getRoleRank(role) {
  const r = normalizeRole(role);
  return r ? ROLE_RANK[r] : 0;
}

function canViewTable(role) {
  return getRoleRank(role) >= ROLE_RANK.reader;
}

function canEditData(role) {
  return getRoleRank(role) >= ROLE_RANK.editor;
}

function canEditStructure(role) {
  return getRoleRank(role) >= ROLE_RANK.manager;
}

function canEditColumns(role) {
  return getRoleRank(role) >= ROLE_RANK.editor;
}

function canDeleteTable(role) {
  return normalizeRole(role) === 'owner';
}

function canManagePermissions(role) {
  return getRoleRank(role) >= ROLE_RANK.manager;
}

function canAssignRole(actorRole, desiredRole) {
  const a = normalizeRole(actorRole);
  const d = normalizeRole(desiredRole);
  if (!a || !d) return false;
  if (d === 'owner') return false;
  if (a === 'owner') return d === 'manager' || d === 'editor' || d === 'reader';
  if (a === 'manager') return d === 'editor' || d === 'reader';
  return false;
}

function canRemoveMember(actorRole, targetRole) {
  const a = normalizeRole(actorRole);
  const t = normalizeRole(targetRole);
  if (!a || !t) return false;
  if (t === 'owner') return false;
  if (a === 'owner') return true;
  if (a === 'manager') return t === 'editor' || t === 'reader';
  return false;
}

module.exports = {
  normalizeRole,
  getRoleRank,
  canViewTable,
  canEditData,
  canEditStructure,
  canEditColumns,
  canDeleteTable,
  canManagePermissions,
  canAssignRole,
  canRemoveMember,
};
