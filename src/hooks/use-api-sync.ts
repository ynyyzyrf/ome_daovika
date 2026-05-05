import { useState, useEffect, useCallback } from 'react'
import { ApiSyncConfig, SyncLogEntry } from '@/types'
import { apiService } from '@/lib/api'
import { toast } from 'sonner'

export function useApiSync(tableId: string | null) {
  const [configs, setConfigs] = useState<ApiSyncConfig[]>([])
  const [logs, setLogs] = useState<SyncLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [syncingId, setSyncingId] = useState<string | null>(null)

  const loadConfigs = useCallback(async () => {
    if (!tableId) return
    setLoading(true)
    try {
      const data = await apiService.getSyncConfigs(tableId)
      setConfigs(Array.isArray(data) ? data : [])
    } catch (err) {
      console.error('Failed to load sync configs:', err)
      setConfigs([])
    } finally {
      setLoading(false)
    }
  }, [tableId])

  const createConfig = useCallback(async (data: Partial<ApiSyncConfig>) => {
    if (!tableId) throw new Error('No table selected')
    const result = await apiService.createSyncConfig(tableId, data)
    await loadConfigs()
    return result
  }, [tableId, loadConfigs])

  const updateConfig = useCallback(async (configId: string, data: Partial<ApiSyncConfig>) => {
    if (!tableId) throw new Error('No table selected')
    const result = await apiService.updateSyncConfig(tableId, configId, data)
    await loadConfigs()
    return result
  }, [tableId, loadConfigs])

  const deleteConfig = useCallback(async (configId: string) => {
    if (!tableId) throw new Error('No table selected')
    await apiService.deleteSyncConfig(tableId, configId)
    await loadConfigs()
  }, [tableId, loadConfigs])

  const testConnection = useCallback(async (configId: string) => {
    if (!tableId) throw new Error('No table selected')
    return apiService.testSyncConfig(tableId, configId)
  }, [tableId])

  const triggerSync = useCallback(async (configId: string) => {
    if (!tableId) throw new Error('No table selected')
    setSyncingId(configId)
    try {
      await apiService.triggerSync(tableId, configId)
      toast.success('同步已启动')
      // Wait a moment then refresh configs and logs
      setTimeout(() => {
        loadConfigs()
        loadLogs()
      }, 1000)
    } catch (err) {
      toast.error('同步启动失败')
      throw err
    } finally {
      setSyncingId(null)
    }
  }, [tableId, loadConfigs])

  const loadLogs = useCallback(async (configId?: string) => {
    if (!tableId) return
    try {
      const data = await apiService.getSyncLogs(tableId, configId)
      setLogs(Array.isArray(data) ? data : [])
    } catch (err) {
      console.error('Failed to load sync logs:', err)
    }
  }, [tableId])

  useEffect(() => {
    if (tableId) {
      loadConfigs()
    } else {
      setConfigs([])
      setLogs([])
    }
  }, [tableId, loadConfigs])

  return {
    configs,
    logs,
    loading,
    syncingId,
    loadConfigs,
    createConfig,
    updateConfig,
    deleteConfig,
    testConnection,
    triggerSync,
    loadLogs,
  }
}
