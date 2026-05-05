import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { RadioTower, Play, History, Plus, Settings, Loader2 } from 'lucide-react';
import type { ApiSyncConfig } from '@/types';

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  success: 'default',
  error: 'destructive',
  running: 'secondary',
  partial: 'outline',
};

const STATUS_LABEL: Record<string, string> = {
  success: '成功',
  error: '失败',
  running: '同步中',
  partial: '部分成功',
};

interface SyncConfigListProps {
  configs: ApiSyncConfig[];
  loading: boolean;
  syncingId: string | null;
  onAdd: () => void;
  onEdit: (configId: string) => void;
  onTrigger: (configId: string) => void;
  onHistory: (configId?: string) => void;
}

export function SyncConfigList({
  configs,
  loading,
  syncingId,
  onAdd,
  onEdit,
  onTrigger,
  onHistory,
}: SyncConfigListProps) {
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="px-3 py-2">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors mb-2"
      >
        <RadioTower className="h-4 w-4" />
        <span className="flex-1 text-left">API 同步</span>
        <Badge variant="outline" className="text-xs px-1.5">
          {configs.length}
        </Badge>
      </button>

      {expanded && (
        <div className="space-y-1">
          {loading ? (
            <div className="flex items-center justify-center py-3">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : configs.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-2">暂无同步配置</p>
          ) : (
            configs.map((cfg) => (
              <div
                key={cfg.id}
                className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-accent cursor-pointer transition-colors"
                onClick={() => onEdit(cfg.id)}
              >
                <span
                  className={`inline-block h-2 w-2 rounded-full shrink-0 ${
                    cfg.last_sync_status === 'success'
                      ? 'bg-green-500'
                      : cfg.last_sync_status === 'error'
                      ? 'bg-red-500'
                      : cfg.last_sync_status === 'running'
                      ? 'bg-amber-400 animate-pulse'
                      : 'bg-gray-300'
                  }`}
                />
                <span className="flex-1 truncate">{cfg.name}</span>
                <span className="flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button
                    onClick={(e) => { e.stopPropagation(); onTrigger(cfg.id); }}
                    disabled={syncingId === cfg.id}
                    className="p-1 hover:bg-background rounded"
                    title="立即同步"
                  >
                    {syncingId === cfg.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); onHistory(cfg.id); }}
                    className="p-1 hover:bg-background rounded"
                    title="同步历史"
                  >
                    <History className="h-3 w-3" />
                  </button>
                </span>
              </div>
            ))
          )}

          <div className="flex gap-1 pt-1">
            <Button variant="ghost" size="sm" className="w-full h-7 text-xs" onClick={onAdd}>
              <Plus className="h-3 w-3 mr-1" />
              添加同步
            </Button>
            {configs.length > 0 && (
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => onHistory()} title="全部历史">
                <History className="h-3 w-3" />
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
