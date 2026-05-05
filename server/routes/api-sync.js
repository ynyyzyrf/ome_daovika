const express = require('express');
const router = express.Router();
const DatabaseWrapper = require('../db');
const { getRequestUsername } = require('../utils/request-user');
const { runSync } = require('../utils/sync-engine');
const syncScheduler = require('../utils/sync-scheduler');

const db = new DatabaseWrapper();

const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
  fn(...args, (err, res) => {
    if (err) reject(err);
    else resolve(res);
  });
});

// ── RBAC helpers ──────────────────────────────

async function getUserRole(tableId, req) {
  const username = getRequestUsername(req);
  if (username === 'admin') return 'owner';
  const table = await runAsync(db.getTable.bind(db), tableId);
  if (!table) return null;
  if (table.created_by === username) return 'owner';
  // Check table_members
  const members = await runAsync(db.getTableMembers.bind(db), tableId);
  const member = (members || []).find(m => m.username === username);
  return member ? member.role : null;
}

async function requireRole(tableId, req, res, minRole) {
  const role = await getUserRole(tableId, req);
  if (!role) {
    res.status(404).json({ error: 'Table not found' });
    return false;
  }
  const hierarchy = { owner: 4, manager: 3, editor: 2, reader: 1 };
  if ((hierarchy[role] || 0) < (hierarchy[minRole] || 0)) {
    res.status(403).json({ error: 'Insufficient permissions' });
    return false;
  }
  return true;
}

// ── CRUD Endpoints ────────────────────────────

/**
 * GET /api/tables/:tableId/sync-configs
 * List all sync configs for a table (mask sensitive fields).
 */
router.get('/:tableId/sync-configs', async (req, res) => {
  const { tableId } = req.params;
  if (!await requireRole(tableId, req, res, 'reader')) return;

  try {
    const configs = await runAsync(db.getApiSyncConfigs.bind(db), tableId);
    // Mask sensitive auth fields
    const safe = configs.map(c => ({
      ...c,
      auth_config: c.auth_config ? maskAuthConfig(c.auth_type, c.auth_config) : c.auth_config,
    }));
    res.json(safe);
  } catch (err) {
    console.error('Error listing sync configs:', err);
    res.status(500).json({ error: 'Failed to list sync configs' });
  }
});

/**
 * POST /api/tables/:tableId/sync-configs
 * Create a new sync config.
 */
router.post('/:tableId/sync-configs', async (req, res) => {
  const { tableId } = req.params;
  if (!await requireRole(tableId, req, res, 'manager')) return;

  try {
    const username = getRequestUsername(req);
    const data = {
      ...req.body,
      table_id: tableId,
      created_by: username,
    };

    // Validate required fields
    if (!data.name || !data.api_url || !data.response_mapping) {
      return res.status(400).json({ error: 'Missing required fields: name, api_url, response_mapping' });
    }

    const config = await runAsync(db.createApiSyncConfig.bind(db), data);

    // Reload scheduler if scheduled mode
    if (config.sync_mode === 'scheduled') {
      syncScheduler.reload().catch(err => console.error('Failed to reload scheduler:', err));
    }

    res.status(201).json(config);
  } catch (err) {
    console.error('Error creating sync config:', err);
    res.status(500).json({ error: 'Failed to create sync config' });
  }
});

/**
 * PUT /api/tables/:tableId/sync-configs/:configId
 * Update a sync config.
 */
router.put('/:tableId/sync-configs/:configId', async (req, res) => {
  const { tableId, configId } = req.params;
  if (!await requireRole(tableId, req, res, 'manager')) return;

  try {
    const updates = req.body;
    delete updates.id;
    delete updates.table_id;
    // Auto-managed metadata fields - not user-editable
    delete updates.last_sync_at;
    delete updates.last_sync_status;
    delete updates.last_sync_error;
    delete updates.created_by;
    delete updates.created_at;
    delete updates.updated_at;

    // Preserve masked auth fields: if auth_config contains "***", keep the original
    if (updates.auth_config) {
      const existing = await runAsync(db.getApiSyncConfig.bind(db), configId);
      if (existing && existing.auth_config) {
        const current = existing.auth_config;
        const incoming = updates.auth_config;
        if (current.value && incoming.value === '***') {
          incoming.value = current.value;
        }
        if (current.token && incoming.token === '***') {
          incoming.token = current.token;
        }
      }
    }

    const config = await runAsync(db.updateApiSyncConfig.bind(db), configId, updates);

    // Reload scheduler
    syncScheduler.reload().catch(err => console.error('Failed to reload scheduler:', err));

    res.json(config);
  } catch (err) {
    console.error('Error updating sync config:', err);
    res.status(500).json({ error: 'Failed to update sync config' });
  }
});

/**
 * DELETE /api/tables/:tableId/sync-configs/:configId
 * Delete a sync config.
 */
router.delete('/:tableId/sync-configs/:configId', async (req, res) => {
  const { tableId, configId } = req.params;
  if (!await requireRole(tableId, req, res, 'manager')) return;

  try {
    await runAsync(db.deleteApiSyncConfig.bind(db), configId);

    // Reload scheduler
    syncScheduler.reload().catch(err => console.error('Failed to reload scheduler:', err));

    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting sync config:', err);
    res.status(500).json({ error: 'Failed to delete sync config' });
  }
});

/**
 * POST /api/tables/:tableId/sync-configs/:configId/test
 * Test connection — fetch first page and return preview without writing.
 */
router.post('/:tableId/sync-configs/:configId/test', async (req, res) => {
  const { tableId, configId } = req.params;
  if (!await requireRole(tableId, req, res, 'editor')) return;

  try {
    const config = await runAsync(db.getApiSyncConfig.bind(db), configId);
    if (!config) return res.status(404).json({ error: 'Config not found' });

    // Build fetch options
    const fetchOptions = {
      method: config.api_method || 'GET',
      headers: {
        'Accept': 'application/json',
        ...(config.headers || {}),
      },
    };

    // Apply auth
    const authConfig = config.auth_config || {};
    let url = config.api_url;
    switch (config.auth_type) {
      case 'api_key':
        if (authConfig.in === 'query') {
          const sep = url.includes('?') ? '&' : '?';
          url = `${url}${sep}${encodeURIComponent(authConfig.key)}=${encodeURIComponent(authConfig.value)}`;
        } else {
          fetchOptions.headers[authConfig.key] = authConfig.value;
        }
        break;
      case 'bearer':
        fetchOptions.headers['Authorization'] = `Bearer ${authConfig.token}`;
        break;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    fetchOptions.signal = controller.signal;

    let response;
    try {
      response = await fetch(url, fetchOptions);
    } finally {
      clearTimeout(timeout);
    }

    let responseData;
    try {
      responseData = await response.json();
    } catch {
      const text = await response.text().catch(() => '');
      return res.json({
        success: false,
        status: response.status,
        preview: text.slice(0, 2000),
        error: 'Response is not valid JSON',
      });
    }

    if (!response.ok) {
      return res.json({
        success: false,
        status: response.status,
        preview: JSON.stringify(responseData).slice(0, 2000),
      });
    }

    // Extract data array
    const { extractDataArray } = require('../utils/sync-engine');
    const dataArray = extractDataArray(responseData, config.pagination_config);

    // Show first 3 records as preview
    const preview = dataArray.slice(0, 3);
    const truncated = JSON.stringify(responseData).length > 10000;

    res.json({
      success: true,
      status: response.status,
      recordsFound: dataArray.length,
      preview,
      rawTruncated: truncated,
      rawPreview: JSON.stringify(responseData).slice(0, 10000),
    });
  } catch (err) {
    console.error('Error testing sync config:', err);
    res.status(500).json({ error: err.message || 'Test failed' });
  }
});

/**
 * POST /api/tables/:tableId/sync-configs/:configId/trigger
 * Manually trigger a sync. Returns immediately, sync runs asynchronously.
 */
router.post('/:tableId/sync-configs/:configId/trigger', async (req, res) => {
  const { tableId, configId } = req.params;
  if (!await requireRole(tableId, req, res, 'editor')) return;

  try {
    // Run sync asynchronously — do not await
    const syncPromise = runSync(configId).catch(err => {
      console.error(`Async sync ${configId} failed:`, err.message);
    });

    res.json({
      success: true,
      message: 'Sync started',
      configId,
    });
  } catch (err) {
    console.error('Error triggering sync:', err);
    res.status(500).json({ error: err.message || 'Failed to trigger sync' });
  }
});

/**
 * GET /api/tables/:tableId/sync-configs/:configId/logs
 * Get sync execution logs for a config.
 */
router.get('/:tableId/sync-configs/:configId/logs', async (req, res) => {
  const { tableId, configId } = req.params;
  if (!await requireRole(tableId, req, res, 'reader')) return;

  try {
    const limit = parseInt(req.query.limit) || 50;
    const logs = await runAsync(db.getApiSyncLogs.bind(db), configId, { limit });
    res.json(logs);
  } catch (err) {
    console.error('Error listing sync logs:', err);
    res.status(500).json({ error: 'Failed to list sync logs' });
  }
});

/**
 * GET /api/tables/:tableId/sync-logs
 * Get all sync logs for a table across all configs.
 */
router.get('/:tableId/sync-logs', async (req, res) => {
  const { tableId } = req.params;
  if (!await requireRole(tableId, req, res, 'reader')) return;

  try {
    const limit = parseInt(req.query.limit) || 50;
    const logs = await runAsync(db.getTableSyncLogs.bind(db), tableId, { limit });
    res.json(logs);
  } catch (err) {
    console.error('Error listing table sync logs:', err);
    res.status(500).json({ error: 'Failed to list sync logs' });
  }
});

// ── Helpers ────────────────────────────────────

function maskAuthConfig(authType, config) {
  if (!config) return config;
  const masked = { ...config };
  switch (authType) {
    case 'api_key':
      if (masked.value) masked.value = '***';
      break;
    case 'bearer':
      if (masked.token) masked.token = '***';
      break;
  }
  return masked;
}

module.exports = router;
