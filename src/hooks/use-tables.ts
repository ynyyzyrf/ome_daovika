import { useState, useEffect, useRef } from 'react'
import { Table } from '@/types'
import { apiService } from '@/lib/api'
import { toast } from 'sonner'

// 移除瀏覽器本地存儲的行順序工具，改為後端持久化
const ROW_ORDER_KEY_PREFIX = 'tableRowOrder:'
const getLocalRowOrder = (tableId: string): string[] => {
  try {
    const raw = localStorage.getItem(`${ROW_ORDER_KEY_PREFIX}${tableId}`)
    if (!raw) return []
    const ids = JSON.parse(raw)
    return Array.isArray(ids) ? ids : []
  } catch {
    return []
  }
}
const setLocalRowOrder = (tableId: string, orderIds: string[]) => {
  try {
    localStorage.setItem(`${ROW_ORDER_KEY_PREFIX}${tableId}`, JSON.stringify(orderIds))
  } catch (e) {
    console.warn('保存行順序到本地失敗', e)
  }
}
const applyRowOrder = (rows: any[], orderIds: string[]) => {
  if (!orderIds || orderIds.length === 0) return rows
  const idToRow = new Map(rows.map(r => [r.id, r]))
  const ordered: any[] = []
  for (const id of orderIds) {
    const row = idToRow.get(id)
    if (row) {
      ordered.push(row)
      idToRow.delete(id)
    }
  }
  for (const r of rows) {
    if (idToRow.has(r.id)) {
      ordered.push(r)
      idToRow.delete(r.id)
    }
  }
  return ordered
}

const hasLocalAuth = () => {
  try {
    const currentUserName = localStorage.getItem('currentUserName')
      || sessionStorage.getItem('currentUserName')
      || localStorage.getItem('foundation_user_name')
      || sessionStorage.getItem('foundation_user_name')
    const userInfo = localStorage.getItem('userInfo') || sessionStorage.getItem('userInfo')
    const token = localStorage.getItem('oidc_access_token') || sessionStorage.getItem('oidc_access_token')
    return !!(currentUserName || userInfo || token)
  } catch {
    return false
  }
}

export function useTables() {
  const [tables, setTablesState] = useState<Table[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const rowOrderTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const isSameOrder = (a: string[], b: string[]) => {
    if (a === b) return true
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false
    }
    return true
  }

  const scheduleRowOrderPersist = (tableId: string, orderIds: string[]) => {
    const existing = rowOrderTimersRef.current.get(tableId)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      apiService.setRowOrder(tableId, orderIds).catch((err) => {
        console.warn('setRowOrder failed, will continue without toast:', err)
      })
    }, 400)
    rowOrderTimersRef.current.set(tableId, timer)
  }

  // 初始化加載數據
  useEffect(() => {
    loadTables()
  }, [])

  const loadTables = async (options?: { resetRowsForTableIds?: string[] }) => {
    setLoading(true)
    setError(null)

    try {
      if (!hasLocalAuth()) {
        setTablesState([])
        return
      }

      // 獲取所有表格
      const tablesData = await apiService.getTables()

      const incoming = Array.isArray(tablesData) ? tablesData : []
      const resetRowsForTableIds = new Set(options?.resetRowsForTableIds || [])
      setTablesState(prev => {
        const prevById = new Map(prev.map(t => [t.id, t]))
        return incoming.map((table: any) => {
          const prevTable = prevById.get(table.id)
          const shouldResetRows = resetRowsForTableIds.has(table.id)
          return {
            ...table,
            rows: shouldResetRows ? [] : (Array.isArray(prevTable?.rows) ? prevTable!.rows : []),
            rowsLoaded: shouldResetRows ? false : (prevTable?.rowsLoaded === true),
            rowsLoading: shouldResetRows ? false : (prevTable?.rowsLoading === true),
            rowsPage: shouldResetRows ? undefined : prevTable?.rowsPage,
            rowsLimit: shouldResetRows ? undefined : prevTable?.rowsLimit,
            rowsHasMore: shouldResetRows ? undefined : prevTable?.rowsHasMore
          } as Table
        })
      })
    } catch (err) {
      const status = (err as any)?.status
      const data = (err as any)?.data
      const isNotAuthenticated = status === 401 || data?.error === 'NOT_AUTHENTICATED'
      if (isNotAuthenticated) {
        setTablesState([])
        return
      }
      console.error('Error loading tables:', err)
      setError('載入資料時發生錯誤')
      toast.error('無法連接到服務器')
    } finally {
      setLoading(false)
    }
  }

  const loadTableRows = async (
    tableId: string,
    params?: { page?: number; limit?: number; append?: boolean }
  ) => {
    if (!hasLocalAuth()) {
      throw new Error('NOT_AUTHENTICATED')
    }
    const page = typeof params?.page === 'number' && Number.isFinite(params.page) ? Math.max(1, Math.floor(params.page)) : 1
    const limit = typeof params?.limit === 'number' && Number.isFinite(params.limit) ? Math.max(1, Math.floor(params.limit)) : 200
    const append = params?.append === true

    setTablesState(prev =>
      prev.map(table =>
        table.id === tableId
          ? { ...table, rowsLoading: true }
          : table
      )
    )

    try {
      const rows = await apiService.getTableRows(tableId, { page, limit })
      const nextRows = Array.isArray(rows) ? rows : []
      const hasMore = nextRows.length === limit

      setTablesState(prev =>
        prev.map(table => {
          if (table.id !== tableId) return table
          const base = Array.isArray(table.rows) ? table.rows : []
          const merged = append ? [...base, ...nextRows] : nextRows
          return {
            ...table,
            rows: merged,
            rowsLoaded: true,
            rowsLoading: false,
            rowsPage: page,
            rowsLimit: limit,
            rowsHasMore: hasMore
          }
        })
      )

      return nextRows
    } catch (e) {
      setTablesState(prev =>
        prev.map(table =>
          table.id === tableId
            ? { ...table, rowsLoading: false }
            : table
        )
      )
      throw e
    }
  }

  const setTables = async (newTables: Table[] | ((prev: Table[]) => Table[])) => {
    const updatedTables = typeof newTables === 'function' ? newTables(tables) : newTables
    
    // 立即更新本地狀態
    setTablesState(updatedTables)
    
    try {
      toast.success('數據已更新')
    } catch (err) {
      console.error('Error syncing tables:', err)
      toast.error('同步到服務器時發生錯誤')
    }
  }

  const createTable = async (table: Pick<Table, 'name' | 'columns'>) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止新增表格');
      throw new Error('NOT_AUTHENTICATED');
    }
    try {
      const result = await apiService.createTable(table)
      const created = (result?.table || result) as any
      const newTable: Table = {
        ...created,
        rows: [],
        rowsLoaded: true,
        rowsLoading: false,
        rowsPage: 1,
        rowsLimit: 200,
        rowsHasMore: false,
        my_role: created?.my_role ?? 'owner',
      }
      setTablesState(prev => {
        const next = prev.filter(t => t.id !== newTable.id)
        return [...next, newTable]
      })
      toast.success('表格已創建')
      return newTable
    } catch (err) {
      console.error('Error creating table:', err)
      toast.error('創建表格失敗')
      throw err
    }
  }

  const deleteTable = async (tableId: string) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止刪除表格');
      throw new Error('NOT_AUTHENTICATED');
    }
    try {
      // 首先调用deleteTable API检查是否需要确认
      const response = await apiService.deleteTable(tableId);
      
      // 检查是否需要确认删除
      if (response && response.needsConfirmation && response.references) {
        const references = response.references;
        let message = '警告：删除此表格将影响以下引用它的字典子表设置\n\n';
        references.forEach((ref: any) => {
          message += `- ${ref.tableName} 表格的 ${ref.columnName} 字段\n`;
        });
        message += '\n确认要继续删除吗？删除后，相关字段的字典子表设置将被自动取消。';
        
        // 显示确认对话框
        const confirmed = window.confirm(message);
        if (!confirmed) {
          return; // 用户取消删除
        }
        
        // 用户确认后，带confirmed参数再次调用API
        const finalResponse = await apiService.deleteTable(tableId, true);
        
        // 删除成功后更新本地状态
        setTablesState(prev => prev.filter(t => t.id !== tableId))
        toast.success('表格已刪除')
        
        // 如果有更新的引用信息，显示提示
        if (finalResponse.updatedReferences && finalResponse.updatedReferences.length > 0) {
          let refMessage = '已自动移除以下字典子表引用：\n';
          finalResponse.updatedReferences.forEach((ref: any) => {
            refMessage += `- ${ref.tableName} 表格的 ${ref.columnName} 字段\n`;
          });
          toast.info(refMessage, { duration: 5000 });
        }
      } else {
        // 不需要确认，直接删除成功
        setTablesState(prev => prev.filter(t => t.id !== tableId))
        toast.success('表格已刪除')
      }
    } catch (err) {
      console.error('Error deleting table:', err)
      toast.error('刪除表格失敗')
    }
  }

  const updateTable = async (updatedTable: Table) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止更新表格');
      throw new Error('NOT_AUTHENTICATED');
    }
    const prevTable = tables.find(t => t.id === updatedTable.id)
    try {
      // 分離表格結構和行數據
      const { rows, ...tableStructure } = updatedTable
      
      // 更新表格結構
      const response = await apiService.updateTable(updatedTable.id, tableStructure)
      
      // 检查是否需要确认更新（删除列会影响其他表格的字典子表设置）
      if (response && response.needsConfirmation && response.references) {
        const references = response.references;
        
        // 格式化引用信息，确保能正确显示所有受影响的表格和字段
        let message = '警告：删除这些列将影响以下字典子表设置\n\n';
        
        if (Array.isArray(references)) {
          // 处理后端返回的引用数据格式
          references.forEach((refGroup: any) => {
            if (refGroup.references && Array.isArray(refGroup.references)) {
              message += `列 "${refGroup.columnName}" 被以下字段引用：\n`;
              refGroup.references.forEach((ref: any) => {
                message += `- ${ref.tableName} 表格的 ${ref.columnName} 字段\n`;
              });
              message += '\n';
            } else if (refGroup.tableName && refGroup.columnName) {
              // 处理简单格式的引用数据
              message += `- ${refGroup.tableName} 表格的 ${refGroup.columnName} 字段\n`;
            }
          });
        }
        
        message += '\n确认要继续删除吗？删除后，相关字段的字典子表设置将被自动取消。';
        
        // 显示确认对话框
        const confirmed = window.confirm(message);
        if (!confirmed) {
          return; // 用户取消更新
        }
        
        // 用户确认后，带confirmed参数再次调用API
        const finalResponse = await apiService.updateTable(updatedTable.id, tableStructure, true);
        
        if (updatedTable.rows && Array.isArray(updatedTable.rows)) {
          const nextOrderIds = updatedTable.rows.map(r => r.id).filter((id: any) => typeof id === 'string' && id.length === 36)
          const prevOrderIds = Array.isArray(prevTable?.rows) ? prevTable!.rows.map(r => r.id).filter((id: any) => typeof id === 'string' && id.length === 36) : []
          if (!isSameOrder(prevOrderIds, nextOrderIds)) {
            scheduleRowOrderPersist(updatedTable.id, nextOrderIds)
          }
        }
        
        // 如果有更新的引用信息，说明有其他表格的字典子表设置被修改
        // 重新获取所有表格数据以确保最新状态
        if (finalResponse.updatedReferences && finalResponse.updatedReferences.length > 0) {
          // 先显示提示信息
          let refMessage = '已自动移除以下字典子表引用：\n';
          
          // 格式化引用信息
          if (Array.isArray(finalResponse.updatedReferences)) {
            finalResponse.updatedReferences.forEach((refGroup: any) => {
              if (refGroup.references && Array.isArray(refGroup.references)) {
                refMessage += `列 "${refGroup.columnName}" 的引用：\n`;
                refGroup.references.forEach((ref: any) => {
                  refMessage += `- ${ref.tableName} 表格的 ${ref.columnName} 字段\n`;
                });
              } else if (refGroup.tableName && refGroup.columnName) {
                refMessage += `- ${refGroup.tableName} 表格的 ${refGroup.columnName} 字段\n`;
              }
            });
          }
          
          toast.info(refMessage, { duration: 5000 });
          
          // 重新获取所有表格数据，确保引用信息已更新
          await loadTables();
        } else {
          // 如果没有引用更新，只更新当前表格
          setTablesState(prev => 
            prev.map(table => 
              table.id === updatedTable.id ? updatedTable : table
            )
          );
        }
        
        toast.success('表格更新成功')
      } else {
        // 不需要确认，直接更新成功
        if (updatedTable.rows && Array.isArray(updatedTable.rows)) {
          const nextOrderIds = updatedTable.rows.map(r => r.id).filter((id: any) => typeof id === 'string' && id.length === 36)
          const prevOrderIds = Array.isArray(prevTable?.rows) ? prevTable!.rows.map(r => r.id).filter((id: any) => typeof id === 'string' && id.length === 36) : []
          if (!isSameOrder(prevOrderIds, nextOrderIds)) {
            scheduleRowOrderPersist(updatedTable.id, nextOrderIds)
          }
        }
        
        // 如果有更新的引用信息，说明有其他表格的字典子表设置被修改
        // 重新获取所有表格数据以确保最新状态
        if (response && response.updatedReferences && response.updatedReferences.length > 0) {
          // 先显示提示信息
          let message = '表格更新成功，已自动移除以下无效的字典子表引用：\n';
          
          // 格式化引用信息
          if (Array.isArray(response.updatedReferences)) {
            response.updatedReferences.forEach((refGroup: any) => {
              if (refGroup.references && Array.isArray(refGroup.references)) {
                message += `列 "${refGroup.columnName}" 的引用：\n`;
                refGroup.references.forEach((ref: any) => {
                  message += `- ${ref.tableName} 表格的 ${ref.columnName} 字段\n`;
                });
              } else if (refGroup.tableName && refGroup.columnName) {
                message += `- ${refGroup.tableName} 表格的 ${refGroup.columnName} 字段\n`;
              }
            });
          }
          
          toast.info(message, { duration: 5000 });
          
          // 重新获取所有表格数据，确保引用信息已更新
          await loadTables();
        } else {
          // 如果没有引用更新，只更新当前表格
          setTablesState(prev => 
            prev.map(table => 
              table.id === updatedTable.id ? updatedTable : table
            )
          );
        }
      }
    } catch (err) {
      console.error('Error updating table:', err)
      toast.error('更新表格失敗')
    }
  }

  const refresh = async (options?: { reloadRowsForTableId?: string }) => {
    const reloadRowsForTableId = options?.reloadRowsForTableId
    await loadTables(reloadRowsForTableId ? { resetRowsForTableIds: [reloadRowsForTableId] } : undefined)
    if (reloadRowsForTableId) {
      await loadTableRows(reloadRowsForTableId, { page: 1, limit: 200, append: false })
    }
  }

  // 行數據操作方法
  const createRow = async (tableId: string, rowData: any) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止新增行');
      throw new Error('NOT_AUTHENTICATED');
    }
    try {
      const result = await apiService.createRow(tableId, rowData)
      const createdRow = (result && (result as any).row) ? (result as any).row : rowData

      setTablesState(prev =>
        prev.map(table => {
          if (table.id !== tableId) return table
          const nextRows = Array.isArray(table.rows) ? [...table.rows, createdRow] : [createdRow]
          return { ...table, rows: nextRows, rowsLoaded: true }
        })
      )

      return { success: true, rowId: createdRow?.id }
    } catch (err) {
      console.error('Error creating row:', err)
      toast.error('添加數據失敗')
      throw err; // 抛出错误以便上层组件处理
    }
  }

  const updateRow = async (tableId: string, rowId: string, rowData: any) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止更新行');
      throw new Error('NOT_AUTHENTICATED');
    }
    const table = tables.find(t => t.id === tableId);
    const currentRow = table?.rows.find(row => row.id === rowId);
    const isObject = (v: any) => v !== null && typeof v === 'object';
    const isEqual = (a: any, b: any) => {
      if (Object.is(a, b)) return true;
      if (isObject(a) || isObject(b)) {
        try {
          return JSON.stringify(a) === JSON.stringify(b);
        } catch {
          return false;
        }
      }
      return false;
    };
    const payload: any = { id: rowId };
    const source = rowData && typeof rowData === 'object' ? rowData : {};
    for (const [k, v] of Object.entries(source)) {
      if (k === 'id' || k === 'table_id') continue;
      if (k.startsWith('_')) continue;
      if (currentRow && isEqual((currentRow as any)[k], v)) continue;
      payload[k] = v;
    }
    if (Object.keys(payload).length === 1) {
      return { success: true, skipped: true };
    }
    try {
      // 调用API更新数据
      await apiService.updateRow(tableId, rowId, payload)

      setTablesState(prev =>
        prev.map(t => {
          if (t.id !== tableId) return t
          const nextRows = (t.rows || []).map(r => r.id === rowId ? { ...r, ...payload } : r)
          return { ...t, rows: nextRows, rowsLoaded: true }
        })
      )

      return { success: true } // 返回成功标志
    } catch (err) {
      const status = (err as any)?.status
      const data = (err as any)?.data
      const isRowNotFound = status === 404 && data?.error === 'ROW_NOT_FOUND'
      if (isRowNotFound) {
        await createRow(tableId, payload)
        return { success: true, created: true }
      }
      const isForbidden = status === 403 && data?.error === 'FORBIDDEN'
      if (isForbidden) {
        if (data?.reason === 'FIELD_NOT_EDITABLE') {
          const fields = Array.isArray(data?.fields) ? data.fields : []
          const label = fields.length > 0 ? fields.join(', ') : ''
          toast.error(label ? `無權限編輯欄位：${label}` : '無權限編輯該欄位')
        } else {
        toast.error('無權限：請確認已被授予編輯/管理權限')
        }
        throw err
      }
      console.error('Error updating row:', err)
      toast.error('更新數據失敗')
      throw err; // 抛出错误以便上层组件处理
    }
  }

  const deleteRow = async (tableId: string, rowId: string) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止刪除行');
      throw new Error('NOT_AUTHENTICATED');
    }
    try {
      // 调用API删除行
      await apiService.deleteRow(tableId, rowId)

      setTablesState(prev =>
        prev.map(t => {
          if (t.id !== tableId) return t
          const nextRows = (t.rows || []).filter(r => r.id !== rowId)
          return { ...t, rows: nextRows, rowsLoaded: true }
        })
      )
      
      toast.success('數據已刪除')
      return { success: true } // 返回成功标志
    } catch (err) {
      console.error('Error deleting row:', err)
      toast.error('刪除數據失敗')
      throw err; // 抛出错误以便上层组件处理
    }
  }

  const batchUpdateRows = async (tableId: string, operations: any[]) => {
    if (!hasLocalAuth()) {
      toast.error('未登入，禁止批量操作');
      throw new Error('NOT_AUTHENTICATED');
    }
    try {
      await apiService.batchUpdateRows(tableId, operations)
      
      // 重新加載該表格的數據（後端已按 row_orders 排序）
      const rows = await apiService.getTableRows(tableId)
      setTablesState(prev => 
        prev.map(table => 
          table.id === tableId ? { ...table, rows: rows || [], rowsLoaded: true } : table
        )
      )
      
      toast.success('批量操作已完成')
    } catch (err) {
      console.error('Error batch updating rows:', err)
      toast.error('批量操作失敗')
    }
  }

  return {
    tables,
    setTables,
    loadTableRows,
    createTable,
    deleteTable,
    updateTable,
    createRow,
    updateRow,
    deleteRow,
    batchUpdateRows,
    loading,
    error,
    refresh
  }
}
