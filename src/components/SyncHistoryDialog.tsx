import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { SyncLogEntry } from '@/types';

const STATUS_MAP: Record<string, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  success: { label: '成功', variant: 'default' },
  error: { label: '失败', variant: 'destructive' },
  running: { label: '运行中', variant: 'secondary' },
  partial: { label: '部分成功', variant: 'outline' },
};

interface SyncHistoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  logs: SyncLogEntry[];
}

export function SyncHistoryDialog({ open, onOpenChange, logs }: SyncHistoryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[80vh]">
        <DialogHeader>
          <DialogTitle>同步历史</DialogTitle>
        </DialogHeader>

        {logs.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            暂无同步记录
          </div>
        ) : (
          <ScrollArea className="max-h-[60vh]">
            <div className="space-y-2">
              {logs.map(log => {
                const statusInfo = STATUS_MAP[log.status] || { label: log.status, variant: 'outline' as const };
                return (
                  <div
                    key={log.id}
                    className="rounded-lg border p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant={statusInfo.variant}>{statusInfo.label}</Badge>
                        {log.config_name && (
                          <span className="text-sm font-medium">{log.config_name}</span>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {log.started_at ? new Date(log.started_at).toLocaleString('zh-CN') : '-'}
                      </span>
                    </div>
                    <div className="flex gap-4 text-xs text-muted-foreground">
                      <span>获取: {log.records_fetched}</span>
                      <span>新增: {log.records_inserted}</span>
                      <span>更新: {log.records_updated}</span>
                      <span>删除: {log.records_deleted}</span>
                    </div>
                    {log.finished_at && (
                      <div className="text-xs text-muted-foreground">
                        完成: {new Date(log.finished_at).toLocaleString('zh-CN')}
                      </div>
                    )}
                    {log.error_message && (
                      <div className="text-xs text-red-600 bg-red-50 dark:bg-red-950/20 rounded p-2 mt-1">
                        {log.error_message}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  );
}
