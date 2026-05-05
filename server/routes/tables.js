const express = require('express');
const router = express.Router();
// Use DB Factory
const DatabaseWrapper = require('../db');
const { v4: uuidv4 } = require('uuid');
const { getRequestUsername } = require('../utils/request-user');
const { canViewTable, canEditStructure, canEditColumns, canDeleteTable } = require('../utils/table-rbac');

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

function stableColumnSignature(col) {
  const dictRef = col && typeof col.dictRef === 'object' && col.dictRef
    ? { tableId: String(col.dictRef.tableId || ''), columnId: String(col.dictRef.columnId || '') }
    : null;
  const relation = col && typeof col.relation === 'object' && col.relation
    ? {
        targetTableId: String(col.relation.targetTableId || ''),
        targetColumnId: String(col.relation.targetColumnId || ''),
        displayColumnId: String(col.relation.displayColumnId || ''),
        type: String(col.relation.type || ''),
      }
    : null;
  return JSON.stringify({
    id: String(col.id || ''),
    name: String(col.name || ''),
    type: String(col.type || ''),
    options: Array.isArray(col.options) ? col.options.map(String) : null,
    isMultiSelect: typeof col.isMultiSelect === 'boolean' ? col.isMultiSelect : null,
    dictRef,
    relation,
  });
}

function computeVisibleColumnIdSet(policy, columns) {
  if (!policy || !policy.fields || policy.fields.mode !== 'custom') return null;
  const ids = Array.isArray(policy.fields.visibleColumnIds) ? policy.fields.visibleColumnIds : null;
  if (!ids || ids.length === 0) return null;
  const existing = new Set((columns || []).map((c) => String(c.id)));
  const allowed = new Set(ids.map(String).filter((id) => existing.has(id)));
  return allowed.size > 0 ? allowed : null;
}

function filterColumns(columns, visibleSet) {
  if (!visibleSet) return columns;
  return (columns || []).filter((c) => visibleSet.has(String(c.id)));
}

function filterRowByVisibleColumns(row, visibleSet) {
  if (!visibleSet) return row;
  const keep = new Set(['id', 'table_id']);
  const out = {};
  for (const [k, v] of Object.entries(row || {})) {
    if (keep.has(k) || visibleSet.has(k) || (k.endsWith('_relation') && visibleSet.has(k.slice(0, -9)))) out[k] = v;
  }
  return out;
}

/**
 * @swagger
 * components:
 *   schemas:
 *     Table:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         name:
 *           type: string
 *         columns:
 *           type: array
 *           items:
 *             type: object
 *         created_at:
 *           type: string
 *           format: date-time
 *         updated_at:
 *           type: string
 *           format: date-time
 */

// 辅助函数：检测引用关系（包括字典子表和关联字段）
function checkDictReferences(allTables, targetTableId, targetColumnId = null) {
  const references = [];
  
  allTables.forEach(table => {
    try {
      if (typeof table.columns !== 'string') {
        console.warn(`Table ${table.id} has invalid columns format`);
        return;
      }
      
      const columns = JSON.parse(table.columns);
      
      if (!Array.isArray(columns)) {
        console.warn(`Table ${table.id} columns is not an array`);
        return;
      }
      
      columns.forEach(column => {
        if (!column || typeof column !== 'object') return;
        
        if (column.dictRef && 
            typeof column.dictRef === 'object' && 
            column.dictRef.tableId === targetTableId) {
              
          if (targetColumnId) {
            if (!column.dictRef.columnId || column.dictRef.columnId !== targetColumnId) {
              return;
            }
          }
          
          references.push({
            tableId: table.id,
            tableName: table.name,
            columnId: column.id,
            columnName: column.name,
            type: 'dictRef'
          });
        }
        
        if (column.relation && 
            typeof column.relation === 'object' && 
            column.relation.targetTableId === targetTableId) {
              
          if (targetColumnId) {
            if ((!column.relation.targetColumnId || column.relation.targetColumnId !== targetColumnId) &&
                (!column.relation.displayColumnId || column.relation.displayColumnId !== targetColumnId)) {
              return;
            }
          }
          
          references.push({
            tableId: table.id,
            tableName: table.name,
            columnId: column.id,
            columnName: column.name,
            type: 'relation'
          });
        }
      });
    } catch (err) {
      console.error('Error parsing columns for table', table.id, err);
    }
  });
  
  return references;
}

/**
 * @swagger
 * /tables:
 *   get:
 *     summary: Get all tables
 *     responses:
 *       200:
 *         description: List of tables
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Table'
 */
router.get('/', async (req, res) => {
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  try {
    const tables = actor === 'admin'
      ? await runAsync(db.getTables.bind(db))
      : await runAsync(db.getTablesForUser.bind(db), actor);

    const parsedTables = tables.map(table => ({
      ...table,
      columns: typeof table.columns === 'string' ? JSON.parse(table.columns) : table.columns,
      my_role: actor === 'admin' ? 'owner' : (table.my_role || null),
    }));

    res.json(parsedTables);
  } catch (err) {
    console.error('Error getting tables:', err);
    return res.status(500).json({ error: 'Failed to get tables' });
  }
});

/**
 * @swagger
 * /tables/{tableId}:
 *   get:
 *     summary: Get a single table
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Table details with rows
 *       404:
 *         description: Table not found
 */
router.get('/:tableId', (req, res) => {
  const { tableId } = req.params;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  db.getTable(tableId, async (err, table) => {
    if (err) {
      console.error('Error getting table:', err);
      return res.status(500).json({ error: 'Failed to get table' });
    }

    if (!table) {
      return res.status(404).json({ error: 'Table not found' });
    }

    let role = null;
    try {
      role = actor === 'admin' ? 'owner' : await getActorRole(tableId, actor);
      if (!canViewTable(role)) return res.status(403).json({ error: 'FORBIDDEN' });
    } catch (e) {
      return res.status(500).json({ error: 'Failed to check permissions' });
    }

    const rawColumns = typeof table.columns === 'string' ? JSON.parse(table.columns) : table.columns;
    const policy = await getEffectivePolicy(tableId, role);
    const visibleSet = computeVisibleColumnIdSet(policy, rawColumns || []);
    const columns = filterColumns(rawColumns, visibleSet);
    const scopeOwn = (role === 'reader') && policy?.record?.scope === 'own';
    
    try {
      const allTables = actor === 'admin'
        ? await runAsync(db.getTables.bind(db))
        : await runAsync(db.getTablesForUser.bind(db), actor);

      db.getTableRows(tableId, (err, rows) => {
        if (err) {
          console.error('Error getting rows:', err);
          return res.status(500).json({ error: 'Failed to get rows' });
        }

        const parsedRows = rows.map(row => {
          const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
          return { ...data, _createdBy: row.created_by };
        });
        const scopedRows = scopeOwn ? parsedRows.filter((r) => String(r._createdBy || '') === String(actor)) : parsedRows;
        
        processRelationFields(allTables, columns, scopedRows)
          .then(rowsWithRelations => {
            const result = {
              ...table,
              my_role: role,
              columns: columns,
              rows: visibleSet ? rowsWithRelations.map((r) => filterRowByVisibleColumns(r, visibleSet)) : rowsWithRelations
            };

            res.json(result);
          })
          .catch(err => {
            console.error('Error processing relation fields:', err);
            const result = {
              ...table,
              my_role: role,
              columns: columns,
              rows: visibleSet ? scopedRows.map((r) => filterRowByVisibleColumns(r, visibleSet)) : scopedRows
            };
            res.json(result);
          });
      });
    } catch (e) {
      console.error('Error getting tables for relation processing:', e);
      return res.status(500).json({ error: 'Failed to process relations' });
    }
  });
});

function processRelationFields(allTables, columns, rows) {
  return new Promise((resolve, reject) => {
    try {
      const relationColumns = columns.filter(col => col.relation && typeof col.relation === 'object');
      
      if (relationColumns.length === 0) {
        return resolve(rows);
      }

      const tablesMap = {};
      allTables.forEach(table => {
        try {
          tablesMap[table.id] = {
            ...table,
            columns: typeof table.columns === 'string' ? JSON.parse(table.columns) : table.columns
          };
        } catch (e) {
          console.warn(`Failed to parse columns for table ${table.id}`);
        }
      });

      const targetTableIds = new Set();
      relationColumns.forEach(col => {
        if (tablesMap[col.relation.targetTableId]) {
          targetTableIds.add(col.relation.targetTableId);
        }
      });

      if (targetTableIds.size === 0) {
        return resolve(rows);
      }

      const targetTablesData = {};
      let pendingQueries = targetTableIds.size;

      function handleAllDataFetched() {
        try {
          const processedRows = rows.map(row => {
            const processedRow = { ...row };
            
            relationColumns.forEach(col => {
              const relationData = col.relation;
              const targetTable = tablesMap[relationData.targetTableId];
              
              if (!targetTable || !targetTablesData[relationData.targetTableId]) {
                return;
              }
              
              const targetColumn = relationData.targetColumnId;
              const displayColumn = relationData.displayColumnId || targetColumn;
              const isMultiSelect = relationData.multiSelect;
              
              const relationValue = row[col.id];
              
              if (!relationValue) {
                return;
              }

              if (isMultiSelect && Array.isArray(relationValue)) {
                const relatedItems = [];
                
                relationValue.forEach(id => {
                  const matchedRow = targetTablesData[relationData.targetTableId].find(
                    item => item[targetColumn] === id
                  );
                  
                  if (matchedRow) {
                    relatedItems.push({
                      id: matchedRow[targetColumn],
                      display: matchedRow[displayColumn],
                      data: matchedRow
                    });
                  }
                });
                
                processedRow[`${col.id}_relation`] = relatedItems;
              } else {
                const matchedRow = targetTablesData[relationData.targetTableId].find(
                  item => item[targetColumn] === relationValue
                );
                
                if (matchedRow) {
                  processedRow[`${col.id}_relation`] = {
                    id: matchedRow[targetColumn],
                    display: matchedRow[displayColumn],
                    data: matchedRow
                  };
                }
              }
            });
            
            return processedRow;
          });
          
          resolve(processedRows);
        } catch (e) {
          reject(e);
        }
      }

      targetTableIds.forEach(tableId => {
        db.getTableRows(tableId, (err, targetRows) => {
          pendingQueries--;
          
          if (!err && targetRows) {
            targetTablesData[tableId] = targetRows.map(row => {
              try {
                return typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
              } catch (e) {
                console.warn(`Failed to parse data for row in table ${tableId}`);
                return {};
              }
            });
          }
          
          if (pendingQueries === 0) {
            handleAllDataFetched();
          }
        });
      });
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * @swagger
 * /tables:
 *   post:
 *     summary: Create a new table
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               columns:
 *                 type: array
 *     responses:
 *       201:
 *         description: Table created
 */
router.post('/', (req, res) => {
  const { name, columns } = req.body;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  if (!name || !columns) {
    return res.status(400).json({ error: 'Name and columns are required' });
  }

  const tableData = {
    id: uuidv4(),
    name,
    columns,
    created_by: actor
  };

  db.createTable(tableData, async (err) => {
    if (err) {
      console.error('Error creating table:', err);
      return res.status(500).json({ error: 'Failed to create table' });
    }
    try {
      await runAsync(db.upsertTableMember.bind(db), tableData.id, actor, 'owner');
    } catch (e) {
      console.error('Error creating table owner member:', e);
    }
    res.status(201).json({ message: 'Table created successfully', table: tableData });
  });
});

/**
 * @swagger
 * /tables/{tableId}:
 *   put:
 *     summary: Update a table structure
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
 *       200:
 *         description: Table updated
 */
router.put('/:tableId', async (req, res) => {
  const { tableId } = req.params;
  const { name, columns } = req.body;
  const { confirmed = false } = req.query;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  if (!name || !columns) {
    return res.status(400).json({ error: 'Name and columns are required' });
  }

  const actorRole = actor === 'admin' ? 'owner' : await getActorRole(tableId, actor);
  if (!canEditColumns(actorRole)) return res.status(403).json({ error: 'FORBIDDEN', reason: actorRole ? `ROLE_${String(actorRole).toUpperCase()}` : 'NO_MEMBERSHIP' });

  db.getTables(async (err, allTables) => {
    if (err) {
      console.error('Error getting tables for reference check:', err);
      return res.status(500).json({ error: 'Failed to check references' });
    }

    const currentTable = allTables.find(t => t.id === tableId);
    if (!currentTable) {
      return res.status(404).json({ error: 'Table not found' });
    }

    const oldColumns = typeof currentTable.columns === 'string' ? JSON.parse(currentTable.columns) : currentTable.columns;
    if (actorRole === 'editor') {
      if (String(name) !== String(currentTable.name)) {
        return res.status(403).json({ error: 'FORBIDDEN' });
      }
      const nextById = new Map((columns || []).map((c) => [String(c.id), c]));
      for (const oc of oldColumns || []) {
        const nc = nextById.get(String(oc.id));
        if (!nc) return res.status(403).json({ error: 'FORBIDDEN' });
        if (stableColumnSignature(oc) !== stableColumnSignature(nc)) {
          return res.status(403).json({ error: 'FORBIDDEN' });
        }
      }
    }
    const newColumnIds = new Set(columns.map(col => col.id));
    
    const deletedColumns = oldColumns.filter(col => !newColumnIds.has(col.id));
    
    const references = [];
    deletedColumns.forEach(deletedCol => {
      const colReferences = checkDictReferences(allTables, tableId, deletedCol.id);
      if (colReferences.length > 0) {
        references.push({
          columnName: deletedCol.name,
          references: colReferences
        });
      }
    });

    if (references.length > 0 && !confirmed) {
      return res.status(200).json({
        needsConfirmation: true,
        message: '删除这些列将影响其他表格的字典子表设置',
        references: references
      });
    }

    if (references.length > 0) {
      const tablesToUpdate = new Set();
      references.forEach(refGroup => {
        refGroup.references.forEach(ref => {
          tablesToUpdate.add(ref.tableId);
        });
      });

      try {
        for (const refTableId of Array.from(tablesToUpdate)) {
          const r = actor === 'admin' ? 'owner' : await getActorRole(refTableId, actor);
          if (!canEditColumns(r)) {
            const refTable = allTables.find(t => t.id === refTableId);
            return res.status(403).json({ error: 'FORBIDDEN', message: 'insufficient_permission_to_update_referencing_tables', table: refTable ? { id: refTable.id, name: refTable.name } : { id: refTableId } });
          }
        }
      } catch (e) {
        return res.status(500).json({ error: 'Failed to check reference permissions' });
      }

      tablesToUpdate.forEach(refTableId => {
        const refTable = allTables.find(t => t.id === refTableId);
        if (refTable) {
          try {
            const refColumns = typeof refTable.columns === 'string' ? JSON.parse(refTable.columns) : refTable.columns;
            const updatedColumns = refColumns.map(column => {
              if (column.dictRef && typeof column.dictRef === 'object' && column.dictRef.tableId === tableId) {
                const isReferencingDeletedColumn = deletedColumns.some(
                  deletedCol => column.dictRef.columnId === deletedCol.id
                );
                if (isReferencingDeletedColumn) {
                  return { ...column, dictRef: undefined };
                }
              }
              
              if (column.relation && typeof column.relation === 'object' && column.relation.targetTableId === tableId) {
                const isReferencingDeletedColumn = deletedColumns.some(
                  deletedCol => column.relation.targetColumnId === deletedCol.id || 
                               column.relation.displayColumnId === deletedCol.id
                );
                if (isReferencingDeletedColumn) {
                  return { ...column, relation: undefined };
                }
              }
              return column;
            });

            db.updateTable({
              id: refTableId,
              name: refTable.name,
              columns: updatedColumns
            }, (err) => {
              if (err) console.error('Error updating table with removed dict references:', err);
            });
          } catch (parseErr) {
            console.error('Error parsing columns for reference table:', refTableId, parseErr);
          }
        }
      });
    }

    const tableData = {
      id: tableId,
      name,
      columns
    };

    db.updateTable(tableData, (err) => {
      if (err) {
        console.error('Error updating table:', err);
        return res.status(500).json({ error: 'Failed to update table' });
      }

      const response = {
        message: 'Table updated successfully'
      };
      
      if (references.length > 0) {
        response.updatedReferences = references;
        response.note = '已自动移除对被删除列的字典子表引用';
      }
      
      res.json(response);
    });
  });
});

/**
 * @swagger
 * /tables/{tableId}:
 *   delete:
 *     summary: Delete a table
 *     parameters:
 *       - in: path
 *         name: tableId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Table deleted
 */
router.delete('/:tableId', (req, res) => {
  const { tableId } = req.params;
  const { confirmed = false } = req.query;
  const actor = getRequestUsername(req);
  if (!actor) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  db.getTables(async (err, allTables) => {
    if (err) {
      console.error('Error getting tables for reference check:', err);
      return res.status(500).json({ error: 'Failed to check references' });
    }

    try {
      const actorRole = actor === 'admin' ? 'owner' : await getActorRole(tableId, actor);
      if (!canDeleteTable(actorRole)) return res.status(403).json({ error: 'FORBIDDEN' });
    } catch (e) {
      return res.status(500).json({ error: 'Failed to check permissions' });
    }

    const references = checkDictReferences(allTables, tableId);
    
    if (references.length > 0 && !confirmed) {
      return res.status(200).json({
        needsConfirmation: true,
        message: '此表格被其他表格引用为字典子表',
        references: references
      });
    }

    if (references.length > 0) {
      try {
        for (const ref of references) {
          const r = actor === 'admin' ? 'owner' : await getActorRole(ref.tableId, actor);
          if (!canEditStructure(r)) {
            return res.status(403).json({ error: 'FORBIDDEN', message: 'insufficient_permission_to_update_referencing_tables', table: { id: ref.tableId, name: ref.tableName } });
          }
        }
      } catch (e) {
        return res.status(500).json({ error: 'Failed to check reference permissions' });
      }

      references.forEach(ref => {
        const refTable = allTables.find(t => t.id === ref.tableId);
        if (refTable) {
          const updatedColumns = (typeof refTable.columns === 'string' ? JSON.parse(refTable.columns) : refTable.columns).map(column => {
            if (column.dictRef === tableId) {
              return { ...column, dictRef: undefined };
            }
            return column;
          });

          db.updateTable({
            id: refTable.id,
            name: refTable.name,
            columns: updatedColumns
          }, (err) => {
            if (err) console.error('Error updating table with removed dict references:', err);
          });
        }
      });
    }

    db.deleteTable(tableId, (err) => {
      if (err) {
        console.error('Error deleting table:', err);
        return res.status(500).json({ error: 'Failed to delete table' });
      }

      res.json({ 
        message: 'Table deleted successfully',
        updatedReferences: references.length > 0 ? references : undefined,
        note: references.length > 0 ? '已自动移除对被删除表格的字典子表引用' : undefined
      });
    });
  });
});

module.exports = router;
