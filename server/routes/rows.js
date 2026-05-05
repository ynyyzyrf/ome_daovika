const express = require('express');
const router = express.Router();
// Use DB Factory
const DatabaseWrapper = require('../db'); 
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { getRequestUsername } = require('../utils/request-user');
const { canViewTable, canEditData } = require('../utils/table-rbac');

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

async function getTableColumns(tableId) {
  const t = await runAsync(db.getTable.bind(db), tableId);
  const cols = t?.columns ? (typeof t.columns === 'string' ? JSON.parse(t.columns) : t.columns) : [];
  return Array.isArray(cols) ? cols : [];
}

function computeVisibleColumnIdSet(policy, columns) {
  if (!policy || !policy.fields || policy.fields.mode !== 'custom') return null;
  const ids = Array.isArray(policy.fields.visibleColumnIds) ? policy.fields.visibleColumnIds : null;
  if (!ids || ids.length === 0) return null;
  const existing = new Set((columns || []).map((c) => String(c.id)));
  const allowed = new Set(ids.map(String).filter((id) => existing.has(id)));
  return allowed.size > 0 ? allowed : null;
}

function computeEditableColumnIdSet(policy, columns, visibleSet) {
  if (!policy || !policy.fields || policy.fields.mode !== 'custom') return null;
  const ids = Array.isArray(policy.fields.editableColumnIds) ? policy.fields.editableColumnIds : null;
  const existing = new Set((columns || []).map((c) => String(c.id)));
  const base = ids && ids.length > 0 ? ids.map(String) : null;
  const allowed = new Set((base || []).filter((id) => existing.has(id)));
  if (allowed.size > 0) return allowed;
  if (visibleSet) return new Set(visibleSet);
  return null;
}

function filterRowByVisibleColumns(row, visibleSet) {
  if (!visibleSet) return row;
  const keep = new Set(['id', 'table_id', '_createdAt', '_updatedAt', '_position']);
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (keep.has(k) || visibleSet.has(k)) out[k] = v;
  }
  return out;
}

function extractColumnIdsFromPayload(payload, columns) {
  const colIds = new Set((columns || []).map((c) => String(c.id)));
  const keys = Object.keys(payload || {});
  return keys.filter((k) => colIds.has(k));
}

/**
 * @swagger
 * components:
 *   schemas:
 *     Row:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         table_id:
 *           type: string
 *           format: uuid
 *         data:
 *           type: object
 *         created_at:
 *           type: string
 *           format: date-time
 *         updated_at:
 *           type: string
 *           format: date-time
 */

function normalizeOriginalName(name) {
  try {
    const utf8 = Buffer.from(String(name || ''), 'latin1').toString('utf8');
    return utf8
      .replace(/[\x00-\x1F\x7F]/g, '')
      .replace(/[\\/:*?"<>|]/g, '-')
      .trim();
  } catch {
    return String(name || '').trim();
  }
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const { tableId, rowId } = req.params;
    const uploadDir = path.join(__dirname, '..', 'uploads', tableId, rowId);
    fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const originalName = normalizeOriginalName(file.originalname);
    cb(null, uniqueSuffix + '-' + originalName);
  }
});

const upload = multer({ storage });

/**
 * @swagger
 * /tables/{tableId}/rows:
 *   get:
 *     summary: Get rows for a table
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 200
 *     responses:
 *       200:
 *         description: List of rows
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Row'
 */
router.get('/:tableId/rows', (req, res) => {
  const { tableId } = req.params;
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 200;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canViewTable(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      const columns = policy && policy.fields && policy.fields.mode === 'custom' ? await getTableColumns(tableId) : null;
      const visibleSet = computeVisibleColumnIdSet(policy, columns || []);
      const scopeOwn = (role === 'reader') && policy?.record?.scope === 'own';
      return { role, visibleSet, scopeOwn };
    })
    .then((ctx) => {
      if (!ctx) return;

      db.getTableRows(tableId, { page, limit }, (err, rows) => {
        if (err) {
          console.error('Error getting rows:', err);
          return res.status(500).json({ error: 'Failed to get rows' });
        }

        const parsedRows = rows.map(row => {
          const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
          return {
            id: row.id,
            ...data,
            _createdAt: row.created_at,
            _updatedAt: row.updated_at,
            _position: row._position,
            _createdBy: row.created_by
          };
        });

        const scoped = ctx.scopeOwn ? parsedRows.filter((r) => String(r._createdBy || '') === String(actor)) : parsedRows;
        const filtered = ctx.visibleSet ? scoped.map((r) => filterRowByVisibleColumns(r, ctx.visibleSet)) : scoped;
        res.json(filtered);
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

/**
 * @swagger
 * /tables/{tableId}/rows/order:
 *   get:
 *     summary: Get row order
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of row IDs in order
 */
router.get('/:tableId/rows/order', (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(role => {
      if (!canViewTable(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.getRowOrder(tableId, (err, orderIds) => {
        if (err) {
          console.error('Error getting row order:', err);
          return res.status(500).json({ error: 'Failed to get row order' });
        }
        res.json({ orderIds });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

/**
 * @swagger
 * /tables/{tableId}/rows/order:
 *   put:
 *     summary: Update row order
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               orderIds:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Order saved
 */
router.put('/:tableId/rows/order', (req, res) => {
  const { tableId } = req.params;
  const { orderIds } = req.body || {};
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  if (!Array.isArray(orderIds)) {
    return res.status(400).json({ error: 'orderIds must be an array' });
  }

  getActorRole(tableId, actor)
    .then(role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.setRowOrder(tableId, orderIds, (err, result) => {
        if (err) {
          console.error('Error setting row order:', err);
          return res.status(500).json({ error: 'Failed to set row order' });
        }
        const skippedIds = Array.isArray(result?.skippedIds) ? result.skippedIds : [];
        res.json({ message: 'Row order saved', skippedIds });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

/**
 * @swagger
 * /tables/{tableId}/rows:
 *   post:
 *     summary: Create a new row
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       201:
 *         description: Row created
 */
router.post('/:tableId/rows', (req, res) => {
  const { tableId } = req.params;
  const rowData = req.body;
  const id = uuidv4();
  rowData.table_id = tableId;
  rowData.id = id;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN', reason: role ? `ROLE_${String(role).toUpperCase()}` : 'NO_MEMBERSHIP' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      if (role === 'editor' && policy?.record?.canCreate === false) {
        res.status(403).json({ error: 'FORBIDDEN', reason: 'CREATE_DISABLED' });
        return null;
      }
      if (role === 'reader') {
        res.status(403).json({ error: 'FORBIDDEN', reason: 'ROLE_READER' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.createRow(tableId, { ...rowData, _created_by: actor }, (err) => {
        if (err) {
          console.error('Error creating row:', err);
          return res.status(500).json({ error: 'Failed to create row' });
        }
        res.status(201).json({ message: 'Row created successfully', row: rowData });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

/**
 * @swagger
 * /tables/{tableId}/rows/{rowId}:
 *   put:
 *     summary: Update a row
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: rowId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Row updated
 */
router.put('/:tableId/rows/:rowId', (req, res) => {
  const { rowId } = req.params;
  const { tableId } = req.params;
  const rowData = req.body;
  rowData.id = rowId;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN', reason: role ? `ROLE_${String(role).toUpperCase()}` : 'NO_MEMBERSHIP' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      if (role === 'reader') {
        res.status(403).json({ error: 'FORBIDDEN', reason: 'ROLE_READER' });
        return null;
      }
      if (role === 'editor' && policy?.fields?.mode === 'custom') {
        const columns = await getTableColumns(tableId);
        const visibleSet = computeVisibleColumnIdSet(policy, columns);
        const editableSet = computeEditableColumnIdSet(policy, columns, visibleSet);
        if (editableSet) {
          const requestedColumnIds = extractColumnIdsFromPayload(rowData, columns);
          const forbidden = requestedColumnIds.filter((cid) => !editableSet.has(cid));
          if (forbidden.length > 0) {
            res.status(403).json({ error: 'FORBIDDEN', reason: 'FIELD_NOT_EDITABLE', fields: forbidden });
            return null;
          }
        }
      }
      if (role === 'editor' && policy?.record?.scope === 'own') {
        const existing = await runAsync(db.getRow.bind(db), rowId);
        if (existing && existing.created_by && String(existing.created_by) !== String(actor)) {
          res.status(403).json({ error: 'FORBIDDEN', reason: 'OWN_SCOPE' });
          return null;
        }
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.updateRow(rowId, rowData, (err) => {
        if (err) {
          if (String(err.message || '').toLowerCase().includes('row not found')) {
            return res.status(404).json({ error: 'ROW_NOT_FOUND' });
          }
          console.error('Error updating row:', err);
          return res.status(500).json({ error: 'Failed to update row' });
        }
        res.json({ message: 'Row updated successfully' });
      });
    })
    .catch((e) => {
      console.error('Failed to check permissions:', e);
      res.status(500).json({ error: 'Failed to check permissions' });
    });
});

/**
 * @swagger
 * /tables/{tableId}/rows/{rowId}:
 *   delete:
 *     summary: Delete a row
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: rowId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Row deleted
 */
router.delete('/:tableId/rows/:rowId', (req, res) => {
  const { rowId } = req.params;
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      if (role === 'reader') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      if (role === 'editor' && policy?.record?.canDelete === false) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      if (role === 'editor' && policy?.record?.scope === 'own') {
        const existing = await runAsync(db.getRow.bind(db), rowId);
        if (existing && existing.created_by && String(existing.created_by) !== String(actor)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.deleteRow(rowId, (err) => {
        if (err) {
          console.error('Error deleting row:', err);
          return res.status(500).json({ error: 'Failed to delete row' });
        }
        res.json({ message: 'Row deleted successfully' });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

// File upload endpoints (Simplified swagger for brevity)
router.post('/:tableId/rows/:rowId/files/:columnId', upload.single('file'), (req, res) => {
  const { tableId, rowId, columnId } = req.params;
  const file = req.file;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  if (!file) return res.status(400).json({ error: 'No file uploaded' });

  const encodedFileName = encodeURIComponent(file.filename);
  const fileUrl = `/api/uploads/${tableId}/${rowId}/${encodedFileName}`;

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      if (role === 'reader') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      if (role === 'editor' && policy?.fields?.mode === 'custom') {
        const columns = await getTableColumns(tableId);
        const visibleSet = computeVisibleColumnIdSet(policy, columns);
        const editableSet = computeEditableColumnIdSet(policy, columns, visibleSet);
        if (editableSet && !editableSet.has(String(columnId))) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
      }
      if (role === 'editor' && policy?.record?.scope === 'own') {
        const existing = await runAsync(db.getRow.bind(db), rowId);
        if (existing && existing.created_by && String(existing.created_by) !== String(actor)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.getRow(rowId, (err, row) => {
        if (err) return res.status(500).json({ error: 'Failed to get row' });
        if (!row) return res.status(404).json({ error: 'Row not found' });

        const data = typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data;
        const fixedOriginalName = normalizeOriginalName(file.originalname);
        data[columnId] = {
          name: fixedOriginalName,
          size: file.size,
          type: file.mimetype,
          url: fileUrl,
          path: file.path
        };

        db.updateRow(rowId, { id: rowId, ...data }, (updateErr) => {
          if (updateErr) return res.status(500).json({ error: 'Failed to update row with file' });
          res.json({
            message: 'File uploaded and row updated successfully',
            file: {
              name: fixedOriginalName,
              size: file.size,
              type: file.mimetype,
              url: fileUrl
            }
          });
        });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

router.delete('/:tableId/rows/:rowId/files/:columnId', (req, res) => {
  const { rowId, columnId } = req.params;
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, actor)
    .then(async role => {
      if (!canEditData(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      const policy = await getEffectivePolicy(tableId, role);
      if (role === 'reader') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      if (role === 'editor' && policy?.fields?.mode === 'custom') {
        const columns = await getTableColumns(tableId);
        const visibleSet = computeVisibleColumnIdSet(policy, columns);
        const editableSet = computeEditableColumnIdSet(policy, columns, visibleSet);
        if (editableSet && !editableSet.has(String(columnId))) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
      }
      if (role === 'editor' && policy?.record?.scope === 'own') {
        const existing = await runAsync(db.getRow.bind(db), rowId);
        if (existing && existing.created_by && String(existing.created_by) !== String(actor)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
  db.getRow(rowId, (err, row) => {
    if (err) return res.status(500).json({ error: 'Failed to get row' });
    if (!row) return res.status(404).json({ error: 'Row not found' });

    const data = typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data;
    const fileInfo = data[columnId];
    if (fileInfo && fileInfo.path) {
      try { fs.unlinkSync(fileInfo.path); } catch (e) { }
    }
    delete data[columnId];

    db.updateRow(rowId, { id: rowId, ...data }, (updateErr) => {
      if (updateErr) return res.status(500).json({ error: 'Failed to delete file from row' });
      res.json({ message: 'File deleted and row updated successfully' });
    });
  });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

/**
 * @swagger
 * /tables/{tableId}/rows/batch:
 *   post:
 *     summary: Batch operations (create, update, delete)
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               operation:
 *                 type: string
 *                 enum: [create, update, delete]
 *               operations:
 *                 type: array
 *                 items:
 *                   type: object
 *     responses:
 *       200:
 *         description: Batch operation successful
 */
router.post('/:tableId/rows/batch', async (req, res) => {
  const { tableId } = req.params;
  const { operation, operations } = req.body || {};
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  if (!Array.isArray(operations)) {
    return res.status(400).json({ error: 'Invalid operations payload' });
  }

  // Helper to promisify db calls
  const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
    fn(...args, (err, res) => {
      if (err) reject(err);
      else resolve(res);
    });
  });

  try {
    const role = await getActorRole(tableId, actor);
    if (!canEditData(role)) return res.status(403).json({ error: 'FORBIDDEN' });
    const policy = await getEffectivePolicy(tableId, role);
    if (role === 'reader') return res.status(403).json({ error: 'FORBIDDEN' });

    // Note: We are running these in parallel (Promise.all) for performance.
    // In a real transaction, we'd want atomicity. 
    // The current MySQL adapter doesn't expose a transaction object easily to routes.
    // Given the requirements, we prioritize functionality over strict ACID for batch in this migration step.
    
    switch (operation) {
      case 'create': {
        if (role === 'editor' && policy?.record?.canCreate === false) return res.status(403).json({ error: 'FORBIDDEN' });
        await Promise.all(operations.map(op => {
          const id = uuidv4();
          const data = { id, table_id: tableId, ...(op.data || {}) };
          return runAsync(db.createRow.bind(db), tableId, { ...data, _created_by: actor });
        }));
        res.json({ message: `${operations.length} rows created successfully` });
        break;
      }
      case 'delete': {
        if (role === 'editor' && policy?.record?.canDelete === false) return res.status(403).json({ error: 'FORBIDDEN' });
        await Promise.all(operations.map(op => {
          if (role === 'editor' && policy?.record?.scope === 'own') {
            return runAsync(db.getRow.bind(db), op.id).then((row) => {
              if (row && row.created_by && String(row.created_by) !== String(actor)) {
                throw new Error('FORBIDDEN');
              }
              return runAsync(db.deleteRow.bind(db), op.id);
            });
          }
          return runAsync(db.deleteRow.bind(db), op.id);
        }));
        res.json({ message: `${operations.length} rows deleted successfully` });
        break;
      }
      case 'update': {
        if (role === 'editor' && policy?.fields?.mode === 'custom') {
          const columns = await getTableColumns(tableId);
          const visibleSet = computeVisibleColumnIdSet(policy, columns);
          const editableSet = computeEditableColumnIdSet(policy, columns, visibleSet);
          if (editableSet) {
            for (const op of operations) {
              const requestedColumnIds = extractColumnIdsFromPayload(op.data || {}, columns);
              const forbidden = requestedColumnIds.filter((cid) => !editableSet.has(cid));
              if (forbidden.length > 0) return res.status(403).json({ error: 'FORBIDDEN' });
            }
          }
        }
        await Promise.all(operations.map(op => {
          if (role === 'editor' && policy?.record?.scope === 'own') {
            return runAsync(db.getRow.bind(db), op.id).then((row) => {
              if (row && row.created_by && String(row.created_by) !== String(actor)) {
                throw new Error('FORBIDDEN');
              }
              return runAsync(db.updateRow.bind(db), op.id, { id: op.id, ...(op.data || {}) });
            });
          }
          return runAsync(db.updateRow.bind(db), op.id, { id: op.id, ...(op.data || {}) });
        }));
        res.json({ message: `${operations.length} rows updated successfully` });
        break;
      }
      default:
        res.status(400).json({ error: 'Invalid operation' });
    }
  } catch (err) {
    console.error(`Error in batch ${operation}:`, err);
    res.status(500).json({ error: `Failed to ${operation} rows` });
  }
});

module.exports = router;
