import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { Loader2, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { ApiSyncConfig, Column, SyncFieldMapping } from '@/types';

interface SyncConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: ApiSyncConfig | null;
  tableId: string;
  columns: Column[];
  onSubmit: (data: Partial<ApiSyncConfig>) => Promise<any>;
}

const CRON_PRESETS = [
  { label: '每小时', value: '0 * * * *' },
  { label: '每6小时', value: '0 */6 * * *' },
  { label: '每天0点', value: '0 0 * * *' },
  { label: '每周一0点', value: '0 0 * * 1' },
];

function defaultFormData(): Partial<ApiSyncConfig> {
  return {
    name: '',
    api_url: '',
    api_method: 'GET',
    auth_type: 'none',
    auth_config: {},
    headers: {},
    response_mapping: [],
    sync_mode: 'manual',
    sync_strategy: 'append',
    pagination_type: 'none',
    pagination_config: {},
    enabled: true,
  };
}

export function SyncConfigDialog({
  open,
  onOpenChange,
  config,
  tableId,
  columns,
  onSubmit,
}: SyncConfigDialogProps) {
  const [form, setForm] = useState<Partial<ApiSyncConfig>>(defaultFormData);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<any>(null);
  const [showToken, setShowToken] = useState(false);
  const [extraHeaders, setExtraHeaders] = useState<{ key: string; value: string }[]>([]);
  const [activeTab, setActiveTab] = useState('source');

  const isEdit = !!config;

  useEffect(() => {
    if (open) {
      if (config) {
        setForm({ ...config });
        const hdrs = config.headers || {};
        setExtraHeaders(Object.entries(hdrs).map(([key, value]) => ({ key, value: String(value) })));
      } else {
        setForm(defaultFormData());
        setExtraHeaders([]);
      }
      setTestResult(null);
    }
  }, [open, config]);

  const updateField = (field: string, value: any) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  const handleAddHeader = () => {
    setExtraHeaders(prev => [...prev, { key: '', value: '' }]);
  };

  const handleRemoveHeader = (idx: number) => {
    setExtraHeaders(prev => prev.filter((_, i) => i !== idx));
  };

  const handleHeaderChange = (idx: number, field: 'key' | 'value', val: string) => {
    setExtraHeaders(prev => prev.map((h, i) => i === idx ? { ...h, [field]: val } : h));
  };

  const updateMapping = (columnId: string, sourcePath: string, transform?: string) => {
    const current = form.response_mapping || [];
    const existing = current.findIndex(m => m.targetColumnId === columnId);
    if (existing >= 0) {
      const updated = [...current];
      updated[existing] = { ...updated[existing], sourcePath, transform: transform as any };
      updateField('response_mapping', updated);
    } else {
      updateField('response_mapping', [...current, { sourcePath, targetColumnId: columnId, transform: transform as any }]);
    }
  };

  const getMappingForColumn = (columnId: string): SyncFieldMapping | undefined => {
    return (form.response_mapping || []).find(m => m.targetColumnId === columnId);
  };

  const handleTest = async () => {
    if (!config?.id) {
      toast.error('请先保存配置');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      // Import here to avoid circular dependency
      const { apiService } = await import('@/lib/api');
      const result = await apiService.testSyncConfig(tableId, config.id);
      setTestResult(result);
      if (result.success) {
        toast.success(`测试成功，找到 ${result.recordsFound} 条记录`);
      } else {
        toast.error(`测试失败: HTTP ${result.status}`);
      }
    } catch (err: any) {
      setTestResult({ success: false, error: err.message });
      toast.error('测试连接失败');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!form.name || !form.api_url) {
      toast.error('请填写名称和API地址');
      return;
    }
    setSaving(true);
    try {
      // Build headers object from extraHeaders
      const headersObj: Record<string, string> = {};
      for (const h of extraHeaders) {
        if (h.key.trim()) headersObj[h.key.trim()] = h.value;
      }
      updateField('headers', headersObj);

      await onSubmit({ ...form, headers: headersObj });
      toast.success(isEdit ? '配置已更新' : '配置已创建');
      onOpenChange(false);
    } catch (err: any) {
      console.error('保存失败详细错误:', err);
      toast.error(`保存失败: ${err?.message || err || '未知错误'}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? '编辑同步配置' : '添加同步配置'}</DialogTitle>
          <DialogDescription>
            配置外部 API 并将数据同步到当前表
          </DialogDescription>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="grid grid-cols-4">
            <TabsTrigger value="source">来源设定</TabsTrigger>
            <TabsTrigger value="mapping">字段映射</TabsTrigger>
            <TabsTrigger value="settings">同步设定</TabsTrigger>
            <TabsTrigger value="test">测试与保存</TabsTrigger>
          </TabsList>

          {/* Tab 1: Source Settings */}
          <TabsContent value="source" className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>配置名称</Label>
              <Input
                value={form.name || ''}
                onChange={e => updateField('name', e.target.value)}
                placeholder="例如：员工信息同步"
              />
            </div>
            <div className="space-y-2">
              <Label>API 地址</Label>
              <Input
                value={form.api_url || ''}
                onChange={e => updateField('api_url', e.target.value)}
                placeholder="https://api.example.com/v1/users"
              />
            </div>
            <div className="space-y-2">
              <Label>请求方法</Label>
              <Select
                value={form.api_method || 'GET'}
                onValueChange={v => updateField('api_method', v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="GET">GET</SelectItem>
                  <SelectItem value="POST">POST</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>认证方式</Label>
              <Select
                value={form.auth_type || 'none'}
                onValueChange={v => updateField('auth_type', v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">无认证</SelectItem>
                  <SelectItem value="api_key">API Key</SelectItem>
                  <SelectItem value="bearer">Bearer Token</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.auth_type === 'api_key' && (
              <div className="space-y-3 rounded-lg border p-4">
                <div className="space-y-2">
                  <Label>Key 名称</Label>
                  <Input
                    value={form.auth_config?.key || ''}
                    onChange={e => updateField('auth_config', { ...form.auth_config, key: e.target.value })}
                    placeholder="X-API-Key"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Key 值</Label>
                  <Input
                    type="password"
                    value={form.auth_config?.value || ''}
                    onChange={e => updateField('auth_config', { ...form.auth_config, value: e.target.value })}
                    placeholder="sk-..."
                  />
                </div>
                <div className="space-y-2">
                  <Label>传递位置</Label>
                  <Select
                    value={form.auth_config?.in || 'header'}
                    onValueChange={v => updateField('auth_config', { ...form.auth_config, in: v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="header">Header</SelectItem>
                      <SelectItem value="query">Query Parameter</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {form.auth_type === 'bearer' && (
              <div className="space-y-3 rounded-lg border p-4">
                <div className="space-y-2">
                  <Label>Token</Label>
                  <div className="relative">
                    <Input
                      type={showToken ? 'text' : 'password'}
                      value={form.auth_config?.token || ''}
                      onChange={e => updateField('auth_config', { ...form.auth_config, token: e.target.value })}
                      placeholder="eyJhbGciOi..."
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken(!showToken)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                    >
                      {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>自定义请求头</Label>
                <Button variant="ghost" size="sm" onClick={handleAddHeader} className="h-7">
                  <Plus className="h-3 w-3 mr-1" />添加
                </Button>
              </div>
              {extraHeaders.map((h, i) => (
                <div key={i} className="flex gap-2 items-center">
                  <Input
                    placeholder="Header name"
                    value={h.key}
                    onChange={e => handleHeaderChange(i, 'key', e.target.value)}
                    className="flex-1"
                  />
                  <Input
                    placeholder="Value"
                    value={h.value}
                    onChange={e => handleHeaderChange(i, 'value', e.target.value)}
                    className="flex-1"
                  />
                  <Button variant="ghost" size="sm" onClick={() => handleRemoveHeader(i)} className="h-9 w-9 p-0">
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          </TabsContent>

          {/* Tab 2: Field Mapping */}
          <TabsContent value="mapping" className="space-y-4 py-4">
            <p className="text-sm text-muted-foreground">
              设置 API 返回数据中每个字段对应的 JSON 路径。例如用户名字段路径为 <code>user.name</code>
            </p>
            {columns.length === 0 ? (
              <p className="text-sm text-muted-foreground">当前表没有列，请先添加列</p>
            ) : (
              <div className="space-y-3">
                {columns.map(col => {
                  const mapping = getMappingForColumn(col.id);
                  return (
                    <div key={col.id} className="flex items-center gap-3 rounded-lg border p-3">
                      <div className="w-1/3">
                        <Label className="font-medium">{col.name}</Label>
                        <p className="text-xs text-muted-foreground">{col.type}</p>
                      </div>
                      <div className="flex-1">
                        <Input
                          value={mapping?.sourcePath || ''}
                          onChange={e => updateMapping(col.id, e.target.value, mapping?.transform ?? undefined)}
                          placeholder={`JSON 路径 (如 ${col.name.toLowerCase()})`}
                        />
                      </div>
                      <Select
                        value={mapping?.transform || '_none'}
                        onValueChange={v => updateMapping(col.id, mapping?.sourcePath || '', v === '_none' ? undefined : v)}
                      >
                        <SelectTrigger className="w-28">
                          <SelectValue placeholder="不转换" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="_none">不转换</SelectItem>
                          <SelectItem value="lowercase">转小写</SelectItem>
                          <SelectItem value="uppercase">转大写</SelectItem>
                          <SelectItem value="trim">去空格</SelectItem>
                          <SelectItem value="number">转数字</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            )}
          </TabsContent>

          {/* Tab 3: Sync Settings */}
          <TabsContent value="settings" className="space-y-4 py-4">
            <div className="flex items-center justify-between">
              <Label>同步模式</Label>
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">手动</span>
                <Switch
                  checked={form.sync_mode === 'scheduled'}
                  onCheckedChange={v => updateField('sync_mode', v ? 'scheduled' : 'manual')}
                />
                <span className="text-sm text-muted-foreground">定时</span>
              </div>
            </div>

            {form.sync_mode === 'scheduled' && (
              <div className="space-y-3 rounded-lg border p-4">
                <div className="space-y-2">
                  <Label>Cron 表达式</Label>
                  <Input
                    value={form.cron_expression || ''}
                    onChange={e => updateField('cron_expression', e.target.value)}
                    placeholder="0 0 * * *"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {CRON_PRESETS.map(p => (
                    <Button
                      key={p.value}
                      variant="outline"
                      size="sm"
                      onClick={() => updateField('cron_expression', p.value)}
                      className={form.cron_expression === p.value ? 'border-primary' : ''}
                    >
                      {p.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>写入策略</Label>
              <Select
                value={form.sync_strategy || 'append'}
                onValueChange={v => updateField('sync_strategy', v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="append">追加（保留原有数据）</SelectItem>
                  <SelectItem value="upsert">去重更新（需选择去重字段）</SelectItem>
                  <SelectItem value="replace">替换全部（清空后写入）</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.sync_strategy === 'upsert' && (
              <div className="space-y-2">
                <Label>去重字段</Label>
                <Select
                  value={form.dedup_key || '_none'}
                  onValueChange={v => updateField('dedup_key', v === '_none' ? '' : v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择用于去重的列" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_none" className="hidden">不选择</SelectItem>
                    {columns.map(col => (
                      <SelectItem key={col.id} value={col.id}>{col.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label>分页类型</Label>
              <Select
                value={form.pagination_type || 'none'}
                onValueChange={v => updateField('pagination_type', v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">无分页</SelectItem>
                  <SelectItem value="offset">Offset 偏移分页</SelectItem>
                  <SelectItem value="page">Page 页数分页</SelectItem>
                  <SelectItem value="cursor">Cursor 游标分页</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {form.pagination_type !== 'none' && (
              <div className="space-y-3 rounded-lg border p-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>数据路径</Label>
                    <Input
                      value={form.pagination_config?.dataPath || ''}
                      onChange={e => updateField('pagination_config', { ...form.pagination_config, dataPath: e.target.value })}
                      placeholder="data.items"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>每页条数</Label>
                    <Input
                      type="number"
                      value={form.pagination_config?.limitDefault || 100}
                      onChange={e => updateField('pagination_config', { ...form.pagination_config, limitDefault: parseInt(e.target.value) || 100 })}
                    />
                  </div>
                </div>
                {form.pagination_type === 'offset' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>偏移参数名</Label>
                      <Input value={form.pagination_config?.offsetParam || 'offset'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, offsetParam: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>限制参数名</Label>
                      <Input value={form.pagination_config?.limitParam || 'limit'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, limitParam: e.target.value })} />
                    </div>
                  </div>
                )}
                {form.pagination_type === 'page' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>页码参数名</Label>
                      <Input value={form.pagination_config?.pageParam || 'page'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, pageParam: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>每页参数名</Label>
                      <Input value={form.pagination_config?.perPageParam || 'per_page'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, perPageParam: e.target.value })} />
                    </div>
                  </div>
                )}
                {form.pagination_type === 'cursor' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>游标参数名</Label>
                      <Input value={form.pagination_config?.cursorParam || 'cursor'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, cursorParam: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>游标返回路径</Label>
                      <Input value={form.pagination_config?.cursorPath || 'next_cursor'}
                        onChange={e => updateField('pagination_config', { ...form.pagination_config, cursorPath: e.target.value })} />
                    </div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label>请求间隔 (ms, 0=不限制)</Label>
                  <Input
                    type="number"
                    value={form.pagination_config?.rateLimitDelayMs || 0}
                    onChange={e => updateField('pagination_config', { ...form.pagination_config, rateLimitDelayMs: parseInt(e.target.value) || 0 })}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <Label>启用定时同步</Label>
              <Switch
                checked={form.enabled !== false}
                onCheckedChange={v => updateField('enabled', v)}
              />
            </div>
          </TabsContent>

          {/* Tab 4: Test & Save */}
          <TabsContent value="test" className="space-y-4 py-4">
            {config?.id ? (
              <Button
                variant="outline"
                onClick={handleTest}
                disabled={testing}
                className="w-full"
              >
                {testing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                {testing ? '测试中...' : '测试连接'}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">请先保存配置后再测试</p>
            )}

            {testResult && (
              <div className={`rounded-lg border p-4 space-y-2 ${testResult.success ? 'border-green-200 bg-green-50 dark:bg-green-950/20' : 'border-red-200 bg-red-50 dark:bg-red-950/20'}`}>
                <p className="text-sm font-medium">
                  {testResult.success ? `✓ 连接成功，找到 ${testResult.recordsFound} 条记录` : `✗ 连接失败 (HTTP ${testResult.status})`}
                </p>
                {testResult.preview && testResult.preview.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground mb-1">预览数据（前3条）：</p>
                    <pre className="text-xs bg-background rounded p-2 max-h-40 overflow-auto whitespace-pre-wrap">
                      {JSON.stringify(testResult.preview, null, 2)}
                    </pre>
                  </div>
                )}
                {testResult.error && (
                  <p className="text-xs text-red-600">{testResult.error}</p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-4 border-t">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                保存
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
