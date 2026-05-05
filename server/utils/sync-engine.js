const DatabaseWrapper = require('../db');

const db = new DatabaseWrapper();

const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
  fn(...args, (err, res) => {
    if (err) reject(err);
    else resolve(res);
  });
});

/**
 * Resolve a dot-notation path on an object.
 * Supports "user.name", "items[0].id", "profile.email".
 */
function resolveJsonPath(obj, path) {
  if (!path || !obj) return undefined;
  const parts = String(path).split('.');
  let current = obj;
  for (const part of parts) {
    if (current == null) return undefined;
    const arrMatch = part.match(/^(\w+)\[(\d+)\]$/);
    if (arrMatch) {
      current = current[arrMatch[1]];
      if (Array.isArray(current)) current = current[parseInt(arrMatch[2])];
      else return undefined;
    } else {
      current = current[part];
    }
  }
  return current;
}

/**
 * Apply a transform function to a value.
 */
function applyTransform(value, transform) {
  if (!transform || value == null) return value;
  switch (transform) {
    case 'lowercase': return String(value).toLowerCase();
    case 'uppercase': return String(value).toUpperCase();
    case 'trim': return String(value).trim();
    case 'number': {
      const n = Number(value);
      return isNaN(n) ? value : n;
    }
    default: return value;
  }
}

/**
 * Extract data array from API response based on pagination config.
 */
function extractDataArray(response, paginationConfig) {
  const dataPath = paginationConfig?.dataPath;
  if (!dataPath) {
    // Default: return the response if it's an array, otherwise try common keys
    if (Array.isArray(response)) return response;
    if (Array.isArray(response.data)) return response.data;
    if (Array.isArray(response.results)) return response.results;
    if (Array.isArray(response.items)) return response.items;
    if (Array.isArray(response.records)) return response.records;
    if (Array.isArray(response.list)) return response.list;
    return [];
  }
  const data = resolveJsonPath(response, dataPath);
  return Array.isArray(data) ? data : [];
}

/**
 * Extract total count for progress tracking.
 */
function extractTotal(response, paginationConfig) {
  if (!paginationConfig?.totalPath) return null;
  return resolveJsonPath(response, paginationConfig.totalPath);
}

/**
 * Build the next page URL based on pagination type.
 */
function buildPageUrl(baseUrl, paginationConfig, page, response) {
  if (!paginationConfig || paginationConfig.type === 'none') return null;

  const separator = baseUrl.includes('?') ? '&' : '?';

  switch (paginationConfig.type) {
    case 'offset': {
      const offset = (page - 1) * (paginationConfig.limitDefault || 100);
      const param = paginationConfig.offsetParam || 'offset';
      const limitParam = paginationConfig.limitParam || 'limit';
      return `${baseUrl}${separator}${param}=${offset}&${limitParam}=${paginationConfig.limitDefault || 100}`;
    }
    case 'page': {
      const param = paginationConfig.pageParam || 'page';
      const perPageParam = paginationConfig.perPageParam || 'per_page';
      return `${baseUrl}${separator}${param}=${page}&${perPageParam}=${paginationConfig.limitDefault || 100}`;
    }
    case 'cursor': {
      if (!response) return null;
      const cursorPath = paginationConfig.cursorPath || 'next_cursor';
      const nextCursor = resolveJsonPath(response, cursorPath);
      if (!nextCursor) return null;
      const cursorParam = paginationConfig.cursorParam || 'cursor';
      return `${baseUrl}${separator}${cursorParam}=${encodeURIComponent(nextCursor)}`;
    }
    default:
      return null;
  }
}

/**
 * The main sync execution function.
 * @param {string} configId
 * @param {object} [options] - { maxPages }
 * @returns {Promise<object>} sync result summary
 */
async function runSync(configId, options = {}) {
  // 1. Load config
  const config = await runAsync(db.getApiSyncConfig.bind(db), configId);
  if (!config) throw new Error(`Sync config not found: ${configId}`);

  const maxPages = options.maxPages || (config.pagination_config?.maxPages || 100);
  const rateLimitDelay = config.pagination_config?.rateLimitDelayMs || 0;

  // 2. Create log entry
  const logEntry = await runAsync(db.createApiSyncLog.bind(db), {
    config_id: configId,
    table_id: config.table_id,
  });
  const logId = logEntry.id;

  // Update config status to running
  await runAsync(db.updateApiSyncConfig.bind(db), configId, {
    last_sync_status: 'running',
    last_sync_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
  });

  const result = {
    logId,
    recordsFetched: 0,
    recordsInserted: 0,
    recordsUpdated: 0,
    recordsDeleted: 0,
    errors: [],
  };

  try {
    // 3. Resolve target table columns
    const table = await runAsync(db.getTable.bind(db), config.table_id);
    if (!table) throw new Error(`Target table not found: ${config.table_id}`);
    const columns = typeof table.columns === 'string' ? JSON.parse(table.columns) : table.columns;

    // Build columnId -> columnName map
    const columnMap = {};
    for (const col of columns) {
      columnMap[col.id] = col.name;
    }

    // 4. Pagination loop
    const mapping = Array.isArray(config.response_mapping) ? config.response_mapping : [];
    const actor = config.created_by || null;
    let currentPage = 1;
    let hasMore = true;

    while (hasMore && currentPage <= maxPages) {
      // Build URL for current page
      let url;
      if (currentPage === 1) {
        url = config.api_url;
      } else {
        url = buildPageUrl(config.api_url, {
          ...config.pagination_config,
          type: config.pagination_type,
        }, currentPage, null);
        if (!url) break;
      }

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
      switch (config.auth_type) {
        case 'api_key':
          if (authConfig.in === 'query') {
            const separator = url.includes('?') ? '&' : '?';
            url = `${url}${separator}${encodeURIComponent(authConfig.key)}=${encodeURIComponent(authConfig.value)}`;
          } else {
            fetchOptions.headers[authConfig.key] = authConfig.value;
          }
          break;
        case 'bearer':
          fetchOptions.headers['Authorization'] = `Bearer ${authConfig.token}`;
          break;
      }

      // 5. Fetch
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), authConfig.timeoutMs || 30000);
      fetchOptions.signal = controller.signal;

      let response;
      try {
        response = await fetch(url, fetchOptions);
      } finally {
        clearTimeout(timeout);
      }

      // Handle rate limiting
      if (response.status === 429) {
        const retryAfter = parseInt(response.headers.get('Retry-After') || '5');
        await new Promise(r => setTimeout(r, (retryAfter + 1) * 1000));
        // Retry once
        response = await fetch(url, fetchOptions);
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        result.errors.push(`HTTP ${response.status} on page ${currentPage}: ${errorText.slice(0, 500)}`);
        break;
      }

      let responseData;
      try {
        responseData = await response.json();
      } catch {
        result.errors.push(`Non-JSON response on page ${currentPage}`);
        break;
      }

      // 6. Extract data array
      const dataArray = extractDataArray(responseData, config.pagination_config);
      if (dataArray.length === 0) {
        hasMore = false;
        break;
      }

      result.recordsFetched += dataArray.length;

      // 7. Transform each item using field mapping
      const transformedRows = dataArray.map(item => {
        const row = { created_by: actor };
        for (const fieldMap of mapping) {
          let rawValue = resolveJsonPath(item, fieldMap.sourcePath);
          // Fallback: if sourcePath includes array wrapper prefix (e.g. "items.task_id"),
          // try just the last path component on the extracted array element
          if (rawValue === undefined) {
            const parts = String(fieldMap.sourcePath).split('.');
            if (parts.length > 1) {
              rawValue = resolveJsonPath(item, parts[parts.length - 1]);
            }
          }
          row[fieldMap.targetColumnId] = applyTransform(rawValue, fieldMap.transform);
        }
        return row;
      });

      // 8. Write to target table based on strategy
      switch (config.sync_strategy) {
        case 'replace':
          // Delete all existing rows on first page, then append
          if (currentPage === 1) {
            const existingRows = await runAsync(db.getTableRows.bind(db), config.table_id);
            const existingIds = (existingRows || []).map(r => r.id);
            if (existingIds.length > 0) {
              // Delete all rows for this table
              await runAsync(db.deleteTableRows.bind(db), config.table_id);
              result.recordsDeleted = existingIds.length;
            }
          }
          for (const row of transformedRows) {
            const created = await runAsync(db.createRow.bind(db), config.table_id, row);
            if (created) result.recordsInserted++;
          }
          break;

        case 'upsert': {
          const dedupColumnId = config.dedup_key;
          if (!dedupColumnId) {
            for (const row of transformedRows) {
              const created = await runAsync(db.createRow.bind(db), config.table_id, row);
              if (created) result.recordsInserted++;
            }
            break;
          }
          const existingRows = await runAsync(db.getTableRows.bind(db), config.table_id);
          const valueToRowId = new Map();
          for (const row of (existingRows || [])) {
            const rowData = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
            const keyVal = rowData[dedupColumnId];
            if (keyVal != null) {
              valueToRowId.set(String(keyVal), row.id);
            }
          }

          for (const row of transformedRows) {
            const dedupValue = row[dedupColumnId];
            if (dedupValue != null && valueToRowId.has(String(dedupValue))) {
              const existingId = valueToRowId.get(String(dedupValue));
              await runAsync(db.updateRow.bind(db), existingId, row);
              result.recordsUpdated++;
            } else {
              const created = await runAsync(db.createRow.bind(db), config.table_id, row);
              if (created) result.recordsInserted++;
            }
          }
          break;
        }

        case 'append':
        default:
          for (const row of transformedRows) {
            const created = await runAsync(db.createRow.bind(db), config.table_id, row);
            if (created) result.recordsInserted++;
          }
          break;
      }

      // 9. Check if there are more pages
      if (config.pagination_type === 'none') {
        hasMore = false;
      } else if (dataArray.length < (config.pagination_config?.limitDefault || 100)) {
        hasMore = false;
      } else {
        // For cursor pagination, check if next cursor exists
        if (config.pagination_type === 'cursor') {
          const cursorPath = config.pagination_config?.cursorPath || 'next_cursor';
          const nextCursor = resolveJsonPath(responseData, cursorPath);
          if (!nextCursor) hasMore = false;
        }
      }

      // Rate limit delay between pages
      if (hasMore && rateLimitDelay > 0) {
        await new Promise(r => setTimeout(r, rateLimitDelay));
      }

      currentPage++;
    }

    // Determine overall status
    let status = 'success';
    if (result.errors.length > 0 && result.recordsInserted === 0 && result.recordsUpdated === 0) {
      status = 'error';
    } else if (result.errors.length > 0) {
      status = 'partial';
    }

    // 10. Update log
    await runAsync(db.updateApiSyncLog.bind(db), logId, {
      status,
      finished_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      records_fetched: result.recordsFetched,
      records_inserted: result.recordsInserted,
      records_updated: result.recordsUpdated,
      records_deleted: result.recordsDeleted,
      error_message: result.errors.length > 0 ? result.errors.join('; ') : null,
    });

    // 11. Update config status
    await runAsync(db.updateApiSyncConfig.bind(db), configId, {
      last_sync_status: status,
      last_sync_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      last_sync_error: result.errors.length > 0 ? result.errors.join('; ') : null,
    });

    return { ...result, status };
  } catch (err) {
    // Update log with error
    await runAsync(db.updateApiSyncLog.bind(db), logId, {
      status: 'error',
      finished_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      error_message: err.message,
    }).catch(e => console.error('Failed to update sync log:', e));

    await runAsync(db.updateApiSyncConfig.bind(db), configId, {
      last_sync_status: 'error',
      last_sync_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
      last_sync_error: err.message,
    }).catch(e => console.error('Failed to update config status:', e));

    throw err;
  }
}

module.exports = { runSync, resolveJsonPath, applyTransform, extractDataArray };
