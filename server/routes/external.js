const express = require('express');
const router = express.Router();
const DatabaseWrapper = require('../db');
const { isValidApiKey } = require('../utils/api-key');

const db = new DatabaseWrapper();

const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
  fn(...args, (err, res) => {
    if (err) reject(err);
    else resolve(res);
  });
});

const ALLOWED_OPS = new Set(['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte']);

function getApiKey(req) {
  return req.query.apiKey || req.headers['x-api-key'] || null;
}

function checkApiKey(req, res) {
  const apiKey = getApiKey(req);
  if (!apiKey) {
    return res.status(401).json({ error: 'Missing API key. Provide ?apiKey=... or X-API-Key header.' });
  }
  if (!isValidApiKey(apiKey)) {
    return res.status(401).json({ error: 'Invalid API key' });
  }
  return null;
}

// GET /api/external/tables?apiKey=xxx
router.get('/tables', async (req, res) => {
  const authError = checkApiKey(req, res);
  if (authError) return;

  try {
    const tables = await runAsync(db.getTables.bind(db));
    const list = tables.map(t => ({
      id: t.id,
      name: t.name,
    }));
    res.json(list);
  } catch (err) {
    console.error('Error listing tables:', err);
    res.status(500).json({ error: 'Failed to list tables' });
  }
});

const INTERNAL_KEYS = new Set(['id', 'table_id', '_position', '_createdAt', '_createdBy', '_updatedAt', '_created_by']);

const PHONE_TYPES = new Set(['phone', 'tel', 'mobile']);

function isPhoneColumn(col) {
  return col.type && PHONE_TYPES.has(col.type.toLowerCase());
}

function formatPhoneE164(val) {
  if (typeof val !== 'string' && typeof val !== 'number') return val;
  const cleaned = String(val).replace(/[\s\-\(\)\.]/g, '');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return val;
  if (digits.length === 10) {
    return '+' + '1' + digits;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return '+' + digits;
  }
  if (digits.length === 12 && digits.startsWith('1')) {
    return '+' + digits;
  }
  return val;
}

function filterBusinessData(row, columns) {
  const columnNames = (columns || []).map(c => c.name);
  const idToName = {};
  for (const col of columns || []) {
    idToName[col.id] = col.name;
  }

  const phoneColumns = new Set();
  for (const col of columns || []) {
    if (isPhoneColumn(col)) {
      phoneColumns.add(col.name);
    }
  }

  const out = {};
  for (const [key, val] of Object.entries(row)) {
    if (INTERNAL_KEYS.has(key)) continue;
    const name = idToName[key] || key;
    out[name] = phoneColumns.has(name) ? formatPhoneE164(val) : val;
  }

  return out;
}

// GET /api/external/table?tableId=<uuid>&apiKey=xxx
router.get('/table', async (req, res) => {
  const authError = checkApiKey(req, res);
  if (authError) return;

  const { tableId } = req.query;
  if (!tableId) {
    return res.status(400).json({ error: 'Missing tableId' });
  }

  try {
    const table = await runAsync(db.getTable.bind(db), tableId);
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const columns = typeof table.columns === 'string'
      ? JSON.parse(table.columns)
      : table.columns;
    const columnNames = (columns || []).map(c => c.name);

    const rows = await runAsync(db.getTableRows.bind(db), tableId);
    const parsedRows = rows.map(r => {
      const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      return filterBusinessData(data, columns);
    });

    res.json({
      table: { id: table.id, name: table.name },
      rows: parsedRows,
      rowCount: parsedRows.length,
      totalRows: parsedRows.length,
    });
  } catch (err) {
    console.error('Error getting table:', err);
    res.status(500).json({ error: 'Failed to get table' });
  }
});

// GET /api/external/table/query?tableId=<uuid>&apiKey=xxx&field=xxx&op=eq&value=xxx
router.get('/table/query', async (req, res) => {
  const authError = checkApiKey(req, res);
  if (authError) return;

  const { tableId, field, op, value } = req.query;
  if (!tableId) {
    return res.status(400).json({ error: 'Missing tableId' });
  }
  if (!field) {
    return res.status(400).json({ error: 'Missing field' });
  }
  if (value === undefined || value === null) {
    return res.status(400).json({ error: 'Missing value' });
  }

  const operator = (op || 'eq').toLowerCase();
  if (!ALLOWED_OPS.has(operator)) {
    return res.status(400).json({
      error: `Invalid operator: ${operator}. Allowed: ${Array.from(ALLOWED_OPS).join(', ')}`,
    });
  }

  const limit = parseInt(req.query.limit) || 1000;
  const offset = parseInt(req.query.offset) || 0;

  try {
    const table = await runAsync(db.getTable.bind(db), tableId);
    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const columns = typeof table.columns === 'string'
      ? JSON.parse(table.columns)
      : table.columns;
    const columnNames = (columns || []).map(c => c.name);

    // 判断筛选字段是否是电话列，若是则将搜索值也转 E.164
    const isPhoneSearch = (columns || []).some(
      c => c.name === field && isPhoneColumn(c)
    );
    const searchValue = isPhoneSearch ? formatPhoneE164(value) : value;

    const rows = await runAsync(db.getTableRows.bind(db), tableId);
    const parsedRows = rows.map(r => {
      const data = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      return filterBusinessData(data, columns);
    });

    // Apply filter
    const filtered = parsedRows.filter(row => {
      const rowVal = row[field];
      const target = searchValue;

      switch (operator) {
        case 'eq':    return String(rowVal ?? '') === String(target);
        case 'neq':   return String(rowVal ?? '') !== String(target);
        case 'contains': return String(rowVal ?? '').toLowerCase().includes(String(target).toLowerCase());
        case 'gt':    return Number(rowVal) > Number(target);
        case 'gte':   return Number(rowVal) >= Number(target);
        case 'lt':    return Number(rowVal) < Number(target);
        case 'lte':   return Number(rowVal) <= Number(target);
        default:      return false;
      }
    });

    const totalRows = filtered.length;
    const sliced = filtered.slice(offset, offset + limit);

    res.json({
      table: { id: table.id, name: table.name },
      rows: sliced,
      rowCount: sliced.length,
      totalRows,
    });
  } catch (err) {
    console.error('Error querying table:', err);
    res.status(500).json({ error: 'Failed to query table' });
  }
});

module.exports = router;
