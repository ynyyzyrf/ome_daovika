const express = require('express');
const router = express.Router();
const DatabaseWrapper = require('../db');
const { getRequestUsername } = require('../utils/request-user');
const { v4: uuidv4 } = require('uuid');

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

function normalizeHeaderCell(v) {
  if (v == null) return '';
  return String(v).trim();
}

function normalizeRowValue(v) {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  return v;
}

function detectValueKind(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return 'date';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return 'string';
  return 'other';
}

function buildColumn(name, order) {
  return {
    id: uuidv4(),
    name,
    type: 'text',
    order,
  };
}

router.post('/:tableId/import/excel', async (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  const headers = Array.isArray(req.body?.headers) ? req.body.headers.map(normalizeHeaderCell) : null;
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
  if (!headers || !rows) return res.status(400).json({ error: 'invalid_payload' });
  if (headers.length === 0) return res.status(400).json({ error: 'empty_headers' });
  if (rows.length === 0) return res.status(400).json({ error: 'empty_rows' });
  if (rows.length > 5000) return res.status(400).json({ error: 'too_many_rows' });

  try {
    const role = await getActorRole(tableId, actor);
    if (role !== 'owner' && role !== 'manager') return res.status(403).json({ error: 'FORBIDDEN' });

    const table = await runAsync(db.getTable.bind(db), tableId);
    if (!table) return res.status(404).json({ error: 'Table not found' });
    const columns = table.columns ? (typeof table.columns === 'string' ? JSON.parse(table.columns) : table.columns) : [];
    const normalizedColumns = Array.isArray(columns) ? [...columns] : [];
    const colByName = new Map(normalizedColumns.map((c) => [normalizeHeaderCell(c.name), String(c.id)]));
    const seenHeaders = new Set();
    const invalidHeaders = [];
    const duplicateHeaders = [];
    const mixedTypeHeaders = [];
    const usableHeaders = [];

    for (const header of headers) {
      if (!header) {
        invalidHeaders.push(header);
        continue;
      }
      if (seenHeaders.has(header)) {
        duplicateHeaders.push(header);
        continue;
      }
      seenHeaders.add(header);
      usableHeaders.push(header);
    }

    const headersToCreate = [];
    for (const header of usableHeaders) {
      if (colByName.has(header)) continue;

      const kindSet = new Set();
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const kind = detectValueKind(row[header]);
        if (kind) kindSet.add(kind);
        if (kindSet.size > 1) break;
      }
      if (kindSet.size > 1) {
        mixedTypeHeaders.push(header);
        continue;
      }
      headersToCreate.push(header);
    }

    if (usableHeaders.length === 0) {
      return res.status(400).json({
        error: 'no_usable_headers',
        invalidHeaders,
        duplicateHeaders,
      });
    }

    if (headersToCreate.length > 0) {
      let nextOrder = normalizedColumns.reduce((max, col, idx) => {
        if (typeof col?.order === 'number') return Math.max(max, col.order);
        return Math.max(max, idx);
      }, -1) + 1;

      for (const header of headersToCreate) {
        const newColumn = buildColumn(header, nextOrder);
        nextOrder += 1;
        normalizedColumns.push(newColumn);
        colByName.set(header, String(newColumn.id));
      }

      await runAsync(db.updateTable.bind(db), {
        id: tableId,
        name: table.name,
        columns: normalizedColumns,
      });
    }

    const ignoredHeaders = Array.from(new Set([
      ...invalidHeaders,
      ...duplicateHeaders,
      ...mixedTypeHeaders,
    ]));
    const ignoredHeaderSet = new Set(ignoredHeaders);
    const activeHeaders = usableHeaders.filter((header) => !ignoredHeaderSet.has(header) && colByName.has(header));

    if (activeHeaders.length === 0) {
      return res.status(400).json({
        error: 'no_importable_headers',
        invalidHeaders,
        duplicateHeaders,
        mixedTypeHeaders,
      });
    }

    let inserted = 0;
    let skipped = 0;
    for (const r of rows) {
      if (!r || typeof r !== 'object') {
        skipped += 1;
        continue;
      }
      const data = {};
      let hasAnyValue = false;
      for (const h of activeHeaders) {
        const colId = colByName.get(h);
        if (!colId) continue;
        const value = normalizeRowValue(r[h]);
        if (value !== null && value !== '') hasAnyValue = true;
        data[colId] = value;
      }
      if (!hasAnyValue) {
        skipped += 1;
        continue;
      }
      await runAsync(db.createRow.bind(db), tableId, { id: uuidv4(), ...data, _created_by: actor });
      inserted += 1;
    }

    return res.json({
      message: 'imported',
      inserted,
      skipped,
      createdColumns: headersToCreate,
      invalidHeaders,
      duplicateHeaders,
      mixedTypeHeaders,
      ignoredHeaders,
      activeHeaders,
    });
  } catch (e) {
    console.error('Failed to import excel:', e);
    return res.status(500).json({ error: 'Failed to import excel' });
  }
});

module.exports = router;
