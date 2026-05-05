const express = require('express');
const router = express.Router();
const DatabaseWrapper = require('../db');
const { getRequestUsername } = require('../utils/request-user');
const { canViewTable, canEditData, canEditStructure } = require('../utils/table-rbac');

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

// 取得指定表的歷史版本列表
router.get('/:tableId/history', (req, res) => {
  const { tableId } = req.params;
  const { limit, cursor, actor, source, from, to } = req.query;
  const currentUser = getRequestUsername(req);
  if (!currentUser) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });
  try {
    getActorRole(tableId, currentUser)
      .then((role) => {
        if (!canViewTable(role)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
        return role;
      })
      .then((ok) => {
        if (!ok) return;
        db.getHistoryList(
          tableId,
          { limit, cursor, actor, source, from, to },
          (err, list) => {
            if (err) {
              return res.status(500).json({ error: err.message });
            }
            let nextCursor = null;
            if (Array.isArray(list) && list.length > 0) {
              nextCursor = list[list.length - 1].created_at;
            }
            return res.json({ items: list, nextCursor });
          }
        );
      })
      .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 取得指定歷史版本詳細（包含快照）
router.get('/:tableId/history/:historyId', (req, res) => {
  const { tableId, historyId } = req.params;
  const currentUser = getRequestUsername(req);
  if (!currentUser) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, currentUser)
    .then((role) => {
      if (!canViewTable(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.getHistoryEntry(tableId, historyId, (err, entry) => {
        if (err) {
          console.error('Error getting history entry:', err);
          return res.status(404).json({ error: 'History not found' });
        }
        res.json(entry);
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

// 新增歷史版本（若未提供 snapshot，後端自動生成當前快照）
router.post('/:tableId/history', (req, res) => {
  const { tableId } = req.params;
  const { label, source, actor, snapshot } = req.body || {};
  const currentUser = getRequestUsername(req);
  if (!currentUser) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  const handleCreate = (snap) => {
    db.addHistorySnapshot(
      tableId,
      { label, source, actor, snapshot: snap },
      (err, created) => {
        if (err) {
          console.error('Error adding history snapshot:', err);
          return res.status(500).json({ error: 'Failed to create history snapshot' });
        }
        res.status(201).json({ message: 'History snapshot created', entry: created });
      }
    );
  };

  if (snapshot) {
    // 前端提供了快照
    getActorRole(tableId, currentUser)
      .then((role) => {
        if (!canEditData(role)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
        return role;
      })
      .then((ok) => {
        if (!ok) return;
        handleCreate(snapshot);
      })
      .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
  } else {
    // 後端生成當前快照
    getActorRole(tableId, currentUser)
      .then((role) => {
        if (!canEditData(role)) {
          res.status(403).json({ error: 'FORBIDDEN' });
          return null;
        }
        return role;
      })
      .then((ok) => {
        if (!ok) return;
        db.getTableSnapshot(tableId, (snapErr, snap) => {
          if (snapErr) {
            console.error('Error generating snapshot:', snapErr);
            return res.status(500).json({ error: 'Failed to generate snapshot' });
          }
          handleCreate(snap);
        });
      })
      .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
  }
});

// 清除指定表的所有歷史
router.delete('/:tableId/history', (req, res) => {
  const { tableId } = req.params;
  const currentUser = getRequestUsername(req);
  if (!currentUser) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, currentUser)
    .then((role) => {
      if (!canEditStructure(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.clearHistory(tableId, (err) => {
        if (err) {
          console.error('Error clearing history:', err);
          return res.status(500).json({ error: 'Failed to clear history' });
        }
        res.json({ message: 'History cleared' });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

// 回溯到指定歷史版本
router.post('/:tableId/history/:historyId/revert', (req, res) => {
  const { tableId, historyId } = req.params;
  const currentUser = getRequestUsername(req);
  if (!currentUser) return res.status(401).json({ error: 'NOT_AUTHENTICATED' });

  getActorRole(tableId, currentUser)
    .then((role) => {
      if (!canEditStructure(role)) {
        res.status(403).json({ error: 'FORBIDDEN' });
        return null;
      }
      return role;
    })
    .then((ok) => {
      if (!ok) return;
      db.getHistoryEntry(tableId, historyId, (err, entry) => {
        if (err || !entry) {
          console.error('Error fetching history for revert:', err);
          return res.status(404).json({ error: 'History not found' });
        }
        db.revertTableToSnapshot(tableId, entry.snapshot, (revErr) => {
          if (revErr) {
            console.error('Error reverting table to snapshot:', revErr);
            return res.status(500).json({ error: 'Failed to revert to snapshot' });
          }
          res.json({ message: 'Reverted to history snapshot' });
        });
      });
    })
    .catch(() => res.status(500).json({ error: 'Failed to check permissions' }));
});

module.exports = router;
