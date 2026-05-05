import { useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { apiService } from '@/lib/api';
import { toast } from 'sonner';
import { ChevronLeft, Search, Trash2, UserPlus } from 'lucide-react';
import type { TableRole } from '@/types';

type Member = { username: string; role: TableRole; created_at?: string; updated_at?: string };
type SystemUser = { username: string; display_name?: string | null; last_seen_at?: string | null };

const ROLE_LABEL: Record<TableRole, string> = {
  owner: '所有者',
  manager: '管理者',
  editor: '編輯者',
  reader: '閱讀者',
};

const ROLE_ORDER: TableRole[] = ['owner', 'manager', 'editor', 'reader'];

function canManageSelectedRole(actorRole: TableRole, selectedRole: TableRole) {
  if (selectedRole === 'owner') return false;
  if (actorRole === 'owner') return selectedRole === 'manager' || selectedRole === 'editor' || selectedRole === 'reader';
  if (actorRole === 'manager') return selectedRole === 'editor' || selectedRole === 'reader';
  return false;
}

type PermissionLevel = 'manage' | 'edit' | 'read' | 'none';

function roleToPermissionLevel(role: TableRole): PermissionLevel {
  if (role === 'owner' || role === 'manager') return 'manage';
  if (role === 'editor') return 'edit';
  if (role === 'reader') return 'read';
  return 'none';
}

type RolePolicy = {
  record: { canCreate: boolean; canDelete: boolean; scope: 'all' | 'own' };
  fields: { mode: 'all' | 'custom'; visibleColumnIds: string[] | null; editableColumnIds: string[] | null };
};

function defaultPolicy(role: TableRole): RolePolicy | null {
  if (role === 'editor') {
    return { record: { canCreate: true, canDelete: true, scope: 'all' }, fields: { mode: 'all', visibleColumnIds: null, editableColumnIds: null } };
  }
  if (role === 'reader') {
    return { record: { canCreate: false, canDelete: false, scope: 'all' }, fields: { mode: 'all', visibleColumnIds: null, editableColumnIds: null } };
  }
  return null;
}

export function TablePermissionsDialog({
  open,
  onOpenChange,
  tableId,
  actorRole,
  columns,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tableId: string;
  actorRole: TableRole;
  columns: Array<{ id: string; name: string }>;
}) {
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [systemUsers, setSystemUsers] = useState<SystemUser[]>([]);
  const [selectedRole, setSelectedRole] = useState<TableRole>('manager');
  const [view, setView] = useState<'permissions' | 'members'>('permissions');
  const [usernameInput, setUsernameInput] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [policies, setPolicies] = useState<{ editor: RolePolicy; reader: RolePolicy } | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const grouped = useMemo(() => {
    const map: Record<TableRole, Member[]> = { owner: [], manager: [], editor: [], reader: [] };
    for (const m of members) {
      const r = m.role;
      if (map[r]) map[r].push(m);
    }
    return map;
  }, [members]);

  const ownerUsername = useMemo(() => {
    const owner = (grouped.owner || []).find(Boolean);
    return owner?.username || '';
  }, [grouped.owner]);

  const reload = async () => {
    setLoading(true);
    try {
      const [resp, pol] = await Promise.all([
        apiService.getTablePermissions(tableId),
        apiService.getTableRolePolicies(tableId),
      ]);
      const list = Array.isArray((resp as any)?.members) ? (resp as any).members : [];
      setMembers(list);
      setPolicies({
        editor: (pol as any)?.policies?.editor || defaultPolicy('editor')!,
        reader: (pol as any)?.policies?.reader || defaultPolicy('reader')!,
      });
      try {
        const u: any = await apiService.listSystemUsers();
        const users = Array.isArray(u?.users) ? u.users : [];
        setSystemUsers(users);
      } catch {}
      const nextSelected = (actorRole === 'owner')
        ? (ROLE_ORDER.find((r) => r === 'manager') || 'manager')
        : (ROLE_ORDER.find((r) => r === 'editor') || 'editor');
      setSelectedRole((prev) => prev || nextSelected);
    } catch (e: any) {
      toast.error('載入權限失敗');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setView('permissions');
    setUsernameInput('');
    setMemberSearch('');
    reload();
  }, [open, tableId]);

  const selectedMembers = grouped[selectedRole] || [];
  const canManage = canManageSelectedRole(actorRole, selectedRole);
  const permissionLevel = roleToPermissionLevel(selectedRole);
  const filteredSelectedMembers = selectedMembers.filter((m) => {
    const term = memberSearch.trim().toLowerCase();
    if (!term) return true;
    return String(m.username || '').toLowerCase().includes(term);
  });

  const allMemberNames = useMemo(() => new Set(members.map((m) => String(m.username))), [members]);
  const filteredSystemUsers = useMemo(() => {
    const term = memberSearch.trim().toLowerCase();
    const list = systemUsers || [];
    if (!term) return list;
    return list.filter((u) => {
      const name = String(u.username || '').toLowerCase();
      const display = String(u.display_name || '').toLowerCase();
      return name.includes(term) || display.includes(term);
    });
  }, [systemUsers, memberSearch]);

  const activePolicy = useMemo(() => {
    if (!policies) return null;
    if (selectedRole === 'editor') return policies.editor;
    if (selectedRole === 'reader') return policies.reader;
    return null;
  }, [policies, selectedRole]);

  const updateActivePolicy = (next: RolePolicy) => {
    setPolicies((prev) => {
      if (!prev) return prev;
      if (selectedRole === 'editor') return { ...prev, editor: next };
      if (selectedRole === 'reader') return { ...prev, reader: next };
      return prev;
    });
  };

  const savePolicy = async () => {
    if (!activePolicy) return;
    if (selectedRole !== 'editor' && selectedRole !== 'reader') return;
    if (!canManage) {
      toast.error('無權限保存詳細權限');
      return;
    }
    try {
      setSavingPolicy(true);
      await apiService.updateTableRolePolicy(tableId, selectedRole, activePolicy);
      toast.success('已保存');
      await reload();
    } catch {
      toast.error('保存失敗');
    } finally {
      setSavingPolicy(false);
    }
  };

  const addMember = async () => {
    const u = usernameInput.trim();
    if (!u) {
      toast.error('請輸入用戶名');
      return;
    }
    try {
      await apiService.addTableMember(tableId, u, selectedRole);
      toast.success('已添加成員');
      setUsernameInput('');
      await reload();
    } catch (e: any) {
      toast.error('添加成員失敗');
    }
  };

  const addMemberByUsername = async (u: string) => {
    const name = String(u || '').trim();
    if (!name) return;
    try {
      await apiService.addTableMember(tableId, name, selectedRole);
      toast.success('已添加成員');
      await reload();
    } catch (e: any) {
      toast.error('添加成員失敗');
    }
  };

  const removeMember = async (username: string) => {
    try {
      await apiService.removeTableMember(tableId, username);
      toast.success('已移除成員');
      await reload();
    } catch (e: any) {
      toast.error('移除成員失敗');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-4xl max-h-[85vh] overflow-hidden p-0">
        <div className="flex h-[70vh]">
          <div className="w-[220px] border-r border-border bg-muted/30 p-4 overflow-auto">
            <div className="text-sm font-medium mb-3">系統角色</div>
            <div className="space-y-1">
              {ROLE_ORDER.map((r) => (
                <Button
                  key={r}
                  variant={selectedRole === r ? 'secondary' : 'ghost'}
                  size="sm"
                  className="w-full justify-between"
                  onClick={() => {
                    setSelectedRole(r);
                    setView('permissions');
                    setUsernameInput('');
                    setMemberSearch('');
                  }}
                >
                  <span>{ROLE_LABEL[r]}</span>
                  <span className="text-xs text-muted-foreground">{(grouped[r] || []).length}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="flex-1 p-4 overflow-auto">
            <DialogHeader>
              <DialogTitle>高級權限</DialogTitle>
            </DialogHeader>

            {view === 'members' ? (
              <div className="mt-4 space-y-4">
                <div className="flex items-center justify-between">
                  <Button variant="ghost" size="sm" onClick={() => setView('permissions')}>
                    <ChevronLeft className="w-4 h-4 mr-2" />
                    返回
                  </Button>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder="搜索用戶、群組、部門或用戶組"
                      className="pl-9"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canManage || loading}
                    onClick={addMember}
                  >
                    <UserPlus className="w-4 h-4" />
                  </Button>
                </div>
                <Input
                  placeholder="輸入用戶名"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addMember();
                  }}
                  disabled={!canManage || loading}
                />
                {!canManage && (
                  <div className="text-sm text-muted-foreground">你無權限為此角色添加成員</div>
                )}

                {canManage && (
                  <div className="space-y-2">
                    <div className="text-sm text-muted-foreground">系統用戶</div>
                    <div className="max-h-56 overflow-auto border rounded-md">
                      <div className="divide-y">
                        {filteredSystemUsers.map((u) => {
                          const username = String(u.username || '');
                          const display = u.display_name ? String(u.display_name) : '';
                          const already = allMemberNames.has(username);
                          return (
                            <button
                              key={username}
                              type="button"
                              className="w-full px-3 py-2 text-left hover:bg-muted/50 disabled:opacity-50"
                              disabled={already || loading}
                              onClick={() => addMemberByUsername(username)}
                            >
                              <div className="flex items-center justify-between">
                                <div className="text-sm">{display && display !== username ? `${display} (${username})` : username}</div>
                                <div className="text-xs text-muted-foreground">{already ? '已添加' : `添加為${ROLE_LABEL[selectedRole]}`}</div>
                              </div>
                            </button>
                          );
                        })}
                        {filteredSystemUsers.length === 0 && (
                          <div className="px-3 py-2 text-sm text-muted-foreground">暫無可選用戶</div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {loading ? (
                  <div className="text-sm text-muted-foreground">載入中...</div>
                ) : filteredSelectedMembers.length === 0 ? (
                  <div className="text-sm text-muted-foreground">暫無成員</div>
                ) : (
                  <div className="space-y-2">
                    {filteredSelectedMembers.map((m) => (
                      <div key={m.username} className="flex items-center justify-between border rounded-md px-3 py-2">
                        <div className="text-sm">{m.username}</div>
                        {canManage && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => removeMember(m.username)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-6">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-base font-medium">{ROLE_LABEL[selectedRole]}</div>
                    <div className="text-xs text-muted-foreground">{selectedMembers.length} 位成員</div>
                  </div>
                  <div className="flex items-center gap-3">
                    {selectedRole === 'owner' && (
                      <div className="text-sm text-muted-foreground">
                        所有者：{ownerUsername || '-'}
                      </div>
                    )}
                    {canManage && (
                      <Button variant="outline" size="sm" onClick={() => setView('members')}>
                        <UserPlus className="w-4 h-4 mr-2" />
                        添加成員
                      </Button>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="text-sm font-medium">數據權限</div>
                  <div className="text-sm text-muted-foreground">數據表權限</div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled
                      className={`rounded-lg border p-4 text-left ${permissionLevel === 'manage' ? 'border-primary bg-primary/5' : 'border-border'}`}
                    >
                      <div className="text-sm font-medium">可管理</div>
                      <div className="text-xs text-muted-foreground">可配置權限、調整表結構與編輯數據</div>
                    </button>
                    <button
                      type="button"
                      disabled
                      className={`rounded-lg border p-4 text-left ${permissionLevel === 'edit' ? 'border-primary bg-primary/5' : 'border-border'}`}
                    >
                      <div className="text-sm font-medium">可編輯</div>
                      <div className="text-xs text-muted-foreground">可增刪改查數據，無權限管理入口</div>
                    </button>
                    <button
                      type="button"
                      disabled
                      className={`rounded-lg border p-4 text-left ${permissionLevel === 'read' ? 'border-primary bg-primary/5' : 'border-border'}`}
                    >
                      <div className="text-sm font-medium">僅閱讀</div>
                      <div className="text-xs text-muted-foreground">只能查看數據</div>
                    </button>
                    <button
                      type="button"
                      disabled
                      className={`rounded-lg border p-4 text-left ${permissionLevel === 'none' ? 'border-primary bg-primary/5' : 'border-border'}`}
                    >
                      <div className="text-sm font-medium">無權限</div>
                      <div className="text-xs text-muted-foreground">不在成員列表中</div>
                    </button>
                  </div>
                </div>

                {(selectedRole === 'editor' || selectedRole === 'reader') && activePolicy && (
                  <div className="space-y-4">
                    <div className="text-sm font-medium">詳細權限</div>

                    <div className="border rounded-lg">
                      <div className="flex items-center justify-between px-4 py-3 border-b">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">記錄權限</span>
                        </div>
                        <div className="text-xs text-muted-foreground">{selectedRole === 'reader' ? '全部可閱讀' : '全部可編輯'}</div>
                      </div>
                      <div className="p-4 space-y-4">
                        {selectedRole !== 'reader' && (
                          <>
                            <div className="text-sm text-muted-foreground">可對記錄進行的操作</div>
                            <div className="flex items-center gap-6">
                              <label className="flex items-center gap-2 text-sm">
                                <Checkbox
                                  checked={activePolicy.record.canCreate}
                                  onCheckedChange={(v) => updateActivePolicy({ ...activePolicy, record: { ...activePolicy.record, canCreate: !!v } })}
                                  disabled={!canManage}
                                />
                                可新增記錄
                              </label>
                              <label className="flex items-center gap-2 text-sm">
                                <Checkbox
                                  checked={activePolicy.record.canDelete}
                                  onCheckedChange={(v) => updateActivePolicy({ ...activePolicy, record: { ...activePolicy.record, canDelete: !!v } })}
                                  disabled={!canManage}
                                />
                                可刪除記錄
                              </label>
                            </div>
                          </>
                        )}

                        <div className="space-y-2">
                          <div className="text-sm text-muted-foreground">{selectedRole === 'reader' ? '可閱讀的記錄範圍' : '可編輯和刪除的記錄範圍'}</div>
                          <RadioGroup
                            value={activePolicy.record.scope}
                            onValueChange={(v) => {
                              if (v === 'all' || v === 'own') updateActivePolicy({ ...activePolicy, record: { ...activePolicy.record, scope: v } });
                            }}
                            className="space-y-2"
                          >
                            <div className="flex items-center gap-2">
                              <RadioGroupItem value="all" disabled={!canManage} />
                              <Label className="text-sm">所有記錄</Label>
                            </div>
                            <div className="flex items-center gap-2">
                              <RadioGroupItem value="own" disabled={!canManage} />
                              <Label className="text-sm">與成員本人相關的記錄</Label>
                            </div>
                            <div className="flex items-center gap-2 opacity-60">
                              <RadioGroupItem value="condition" disabled />
                              <Label className="text-sm">滿足特定條件的記錄</Label>
                              <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground">增強功能</span>
                            </div>
                          </RadioGroup>
                        </div>
                      </div>
                    </div>

                    <div className="border rounded-lg">
                      <div className="flex items-center justify-between px-4 py-3 border-b">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">字段權限</span>
                        </div>
                        <div className="text-xs text-muted-foreground">{selectedRole === 'reader' ? '全部可閱讀' : '全部可編輯'}</div>
                      </div>
                      <div className="p-4 space-y-4">
                        <RadioGroup
                          value={activePolicy.fields.mode}
                          onValueChange={(v) => {
                            if (v === 'all' || v === 'custom') {
                              const next: RolePolicy = { ...activePolicy, fields: { ...activePolicy.fields, mode: v } };
                              if (v === 'all') {
                                next.fields.visibleColumnIds = null;
                                next.fields.editableColumnIds = null;
                              } else {
                                next.fields.visibleColumnIds = next.fields.visibleColumnIds || columns.map((c) => c.id);
                                next.fields.editableColumnIds = next.fields.editableColumnIds || (selectedRole === 'reader' ? [] : columns.map((c) => c.id));
                              }
                              updateActivePolicy(next);
                            }
                          }}
                          className="space-y-2"
                        >
                          <div className="flex items-center gap-2">
                            <RadioGroupItem value="all" disabled={!canManage} />
                            <Label className="text-sm">所有字段內容{selectedRole === 'reader' ? '可閱讀' : '可編輯'}</Label>
                          </div>
                          <div className="flex items-center gap-2">
                            <RadioGroupItem value="custom" disabled={!canManage} />
                            <Label className="text-sm">自定義權限</Label>
                            <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground">增強功能</span>
                          </div>
                        </RadioGroup>

                        {activePolicy.fields.mode === 'custom' && (
                          <div className="space-y-2">
                            <div className="text-sm text-muted-foreground">選擇字段</div>
                            <div className="max-h-56 overflow-auto border rounded-md">
                              <div className="grid grid-cols-1 divide-y">
                                {columns.map((c) => {
                                  const visible = (activePolicy.fields.visibleColumnIds || []).includes(c.id);
                                  return (
                                    <div key={c.id} className="flex items-center justify-between px-3 py-2">
                                      <div className="text-sm">{c.name}</div>
                                      <div className="flex items-center gap-4">
                                        <label className="flex items-center gap-2 text-sm">
                                          <Checkbox
                                            checked={visible}
                                            onCheckedChange={(v) => {
                                              const nextVisible = new Set(activePolicy.fields.visibleColumnIds || []);
                                              if (v) nextVisible.add(c.id);
                                              else nextVisible.delete(c.id);
                                              const nextEditable = new Set(activePolicy.fields.editableColumnIds || []);
                                              if (selectedRole === 'reader') {
                                                nextEditable.clear();
                                              } else if (!nextVisible.has(c.id)) {
                                                nextEditable.delete(c.id);
                                              }
                                              updateActivePolicy({
                                                ...activePolicy,
                                                fields: {
                                                  ...activePolicy.fields,
                                                  visibleColumnIds: Array.from(nextVisible),
                                                  editableColumnIds: selectedRole === 'reader' ? [] : Array.from(nextEditable),
                                                },
                                              });
                                            }}
                                            disabled={!canManage}
                                          />
                                          可見
                                        </label>
                                        {selectedRole !== 'reader' && (
                                          <label className="flex items-center gap-2 text-sm">
                                            <Checkbox
                                              checked={(activePolicy.fields.editableColumnIds || []).includes(c.id)}
                                              onCheckedChange={(v) => {
                                                const nextVisible = new Set(activePolicy.fields.visibleColumnIds || []);
                                                const nextEditable = new Set(activePolicy.fields.editableColumnIds || []);
                                                if (v) {
                                                  nextVisible.add(c.id);
                                                  nextEditable.add(c.id);
                                                } else {
                                                  nextEditable.delete(c.id);
                                                }
                                                updateActivePolicy({
                                                  ...activePolicy,
                                                  fields: {
                                                    ...activePolicy.fields,
                                                    visibleColumnIds: Array.from(nextVisible),
                                                    editableColumnIds: Array.from(nextEditable),
                                                  },
                                                });
                                              }}
                                              disabled={!canManage || !visible}
                                            />
                                            可編輯
                                          </label>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}

                        {canManage && (
                          <div className="flex justify-end">
                            <Button onClick={savePolicy} disabled={savingPolicy || loading}>
                              保存
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
