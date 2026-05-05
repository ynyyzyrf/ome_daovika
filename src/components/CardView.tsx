import { useState, useRef, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Plus, Edit, Trash2, File, Link, Mail, Phone, Search, Filter, X, CheckSquare, Square, Download, Copy } from 'lucide-react';
import { Table, Row } from '@/types';
import { toast } from 'sonner';
import { isAuthenticated } from '@/lib/auth';

// 為選項生成一致的顏色
const getOptionColor = (option: any, index: number = 0) => {
  const colors = [
    'bg-blue-100 text-blue-800 border-blue-200',
    'bg-green-100 text-green-800 border-green-200', 
    'bg-purple-100 text-purple-800 border-purple-200',
    'bg-orange-100 text-orange-800 border-orange-200',
    'bg-pink-100 text-pink-800 border-pink-200',
    'bg-cyan-100 text-cyan-800 border-cyan-200',
    'bg-yellow-100 text-yellow-800 border-yellow-200',
    'bg-indigo-100 text-indigo-800 border-indigo-200',
    'bg-red-100 text-red-800 border-red-200',
    'bg-emerald-100 text-emerald-800 border-emerald-200'
  ];
  
  // 處理null和undefined
  if (option === null || option === undefined) {
    return colors[index % colors.length];
  }
  
  // 將option轉換為字符串，處理各種數據類型
  let str: string;
  try {
    if (typeof option === 'object') {
      // 對於對象，嘗試序列化
      str = JSON.stringify(option);
    } else {
      str = String(option);
    }
  } catch (e) {
    // 如果序列化失敗，使用索引
    return colors[index % colors.length];
  }
  
  // 使用轉換後的字符串的哈希值來確保相同選項總是得到相同顏色
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // 轉換為32位整數
  }
  
  return colors[Math.abs(hash) % colors.length];
};

interface CardViewProps {
  table: Table;
  onUpdateTable: (table: Table) => void;
  onSetLastOperation?: (op: { label: string; undo: () => Promise<void> } | null) => void;
  onLoadMoreRows?: () => Promise<void>;
  canEditData?: boolean;
}

export function CardView({ table, onUpdateTable: originalOnUpdateTable, onSetLastOperation, onLoadMoreRows, canEditData = true }: CardViewProps) {
  const isAuthenticated = () => !!(localStorage.getItem('currentUserName') || localStorage.getItem('foundation_user_name'));
  const allowDataEdit = !!canEditData;
  // 直接使用原始的onUpdateTable函数，不再使用localStorage
  const onUpdateTable = (updatedTable: Table) => {
    // 调用原始的onUpdateTable函数
    originalOnUpdateTable(updatedTable);
  };
  
  // 修復可能出現的 latin1→utf8 亂碼（mojibake）
  const normalizeFileNameDisplay = (name: string) => {
    if (!name) return '';
    try {
      const looksMojibake = /[�]|Ã|Â|Ð|¥|¤|§/.test(name);
      if (!looksMojibake) return name;
      try {
        // escape + decodeURIComponent 方案
        const repaired = decodeURIComponent(escape(name));
        if (repaired && repaired !== name) return repaired;
      } catch {}
      // TextDecoder 方案：將字元視為 latin1 bytes 再用 utf8 解碼
      const bytes = new Uint8Array(Array.from(name).map((c) => c.charCodeAt(0)));
      const decoded = new TextDecoder('utf-8').decode(bytes);
      return decoded || name;
    } catch {
      return name;
    }
  };

  const normalizeTextDisplay = (text: any) => {
    const s = String(text ?? '');
    if (!s) return '';
    try {
      const looksMojibake = /[�]|Ã|Â|Ð|¥|¤|§/.test(s);
      if (!looksMojibake) return s;
      try {
        const repaired = decodeURIComponent(escape(s));
        if (repaired && repaired !== s) return repaired;
      } catch {}
      const bytes = new Uint8Array(Array.from(s).map((c) => c.charCodeAt(0)));
      const decoded = new TextDecoder('utf-8').decode(bytes);
      return decoded || s;
    } catch {
      return s;
    }
  };

  // 追蹤最新的表格狀態，用於回滾操作避免閉包過期
  const latestTableRef = useRef<Table>(table);
  useEffect(() => {
    latestTableRef.current = table;
  }, [table]);
  
  const [editingRow, setEditingRow] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<Record<string, any>>({});
  const [isAddRowOpen, setIsAddRowOpen] = useState(false);
  const [newRowValues, setNewRowValues] = useState<Record<string, any>>({});
  // 已移除：卡片視圖的點擊外側自動保存功能
  const [searchTerm, setSearchTerm] = useState('');
  const [filters, setFilters] = useState<{ [columnId: string]: string }>({});
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());
  const [isBatchEditOpen, setIsBatchEditOpen] = useState(false);
  const [batchEditColumn, setBatchEditColumn] = useState('');
  const [batchEditValue, setBatchEditValue] = useState('');

  const startEditRow = (row: Row) => {
    if (!allowDataEdit) {
      toast.error('無權限編輯資料');
      return;
    }
    setEditingRow(row.id);
    setEditValues({ ...row });
  };

  const saveEdit = () => {
  if (!allowDataEdit) { toast.error('無權限編輯資料'); return; }
  if (!isAuthenticated()) { toast.error('未登入，禁止編輯'); return; }
    if (!editingRow) return;

    // 快照：更新前的整行資料
    const prevRow = table.rows.find(r => r.id === editingRow);
    if (!prevRow) return;

    const updatedRows: Row[] = table.rows.map(row =>
      row.id === editingRow ? { ...editValues } as Row : row
    );

    onUpdateTable({ ...table, rows: updatedRows });

    // 計算本次修改的欄位差異（用於回滾僅還原變更欄位）
    const changedKeys = Object.keys(editValues).filter(k => (prevRow as any)[k] !== (editValues as any)[k]);
    const revertPatch: Record<string, any> = {};
    for (const key of changedKeys) revertPatch[key] = (prevRow as any)[key];

    setEditingRow(null);
    setEditValues({});
    toast.success('行更新成功');

    // 註冊回滾：僅還原本次修改的欄位
    const titleColId = table.columns[0]?.id;
    const titleForLabel = String((prevRow as any)[titleColId] ?? '未命名');
    const changedNames = changedKeys.map(k => {
      const col = table.columns.find(c => c.id === k);
      return col ? col.name : k;
    });
    onSetLastOperation?.({
      label: `行更新 | 卡片「${titleForLabel}」${changedNames.length ? `變更欄位：${changedNames.join('、')}` : '更新'}`,
      undo: async () => {
        try {
          const current = latestTableRef.current;
          const revertRows = current.rows.map(r => (
            r.id === prevRow.id ? { ...r, ...revertPatch } : r
          ));
          onUpdateTable({ ...current, rows: revertRows });
          toast.success('已回滾卡片視圖行更新');
        } catch (e) {
          console.error('回滾卡片視圖行更新失敗:', e);
          toast.error('回滾卡片視圖行更新失敗');
        }
      },
      //source: '卡片視圖',
    });
  };

  const cancelEdit = () => {
    setEditingRow(null);
    setEditValues({});
  };

  const deleteRow = (rowId: string) => {
    if (!allowDataEdit) {
      toast.error('無權限刪除行');
      return;
    }
    // 快照：被刪除行與其位置
    const deletedIndex = table.rows.findIndex(r => r.id === rowId);
    const deletedRow = table.rows.find(r => r.id === rowId);

    onUpdateTable({
      ...table,
      rows: table.rows.filter(row => row.id !== rowId)
    });
    toast.success('行刪除成功');

    if (deletedRow) {
      const titleColIdDel = table.columns[0]?.id;
      const titleForLabelDel = String((deletedRow as any)[titleColIdDel] ?? '未命名');
      onSetLastOperation?.({
        label: `刪除行 | 刪除卡片「${titleForLabelDel}」`,
        undo: async () => {
          try {
            const current = latestTableRef.current;
            const rows = [...current.rows];
            const insertIndex = Math.min(Math.max(deletedIndex, 0), rows.length);
            if (!rows.some(r => r.id === deletedRow.id)) {
              rows.splice(insertIndex, 0, deletedRow);
            }
            onUpdateTable({ ...current, rows });
            toast.success('已回滾卡片視圖刪除行');
          } catch (e) {
            console.error('回滾卡片視圖刪除行失敗:', e);
            toast.error('回滾卡片視圖刪除行失敗');
          }
        },
        //source: '卡片視圖'
      });
    }
  };

  const addNewRow = () => {
  if (!allowDataEdit) { toast.error('無權限新增卡片'); return; }
  if (!isAuthenticated()) { toast.error('未登入，禁止新增'); return; }
    const newRow: Row = {
      id: Date.now().toString(),
      ...table.columns.reduce((acc, col) => {
        if (newRowValues[col.id] !== undefined) {
          acc[col.id] = newRowValues[col.id];
        } else {
          switch (col.type) {
            case 'boolean':
              acc[col.id] = false;
              break;
            case 'date':
              acc[col.id] = new Date().toISOString().split('T')[0];
              break;
            case 'number':
              acc[col.id] = 0;
              break;
            case 'file':
              acc[col.id] = null;
              break;
            case 'select':
              // 对于选择类型，设置为空字符串
              acc[col.id] = '';
              break;
            default:
              acc[col.id] = '';
          }
        }
        return acc;
      }, {} as Record<string, any>)
    };

    onUpdateTable({
      ...table,
      rows: [...table.rows, newRow] as Row[]
    });

    setNewRowValues({});
    setIsAddRowOpen(false);
    toast.success('行新增成功');

    // 註冊回滾：移除剛新增的行
    const titleColIdNew = table.columns[0]?.id;
    const titleForLabelNew = String((newRow as any)[titleColIdNew] ?? '未命名');
    onSetLastOperation?.({
      label: `新增行 | 新增卡片「${titleForLabelNew}」`,
      undo: async () => {
        try {
          const current = latestTableRef.current;
          const rows = current.rows.filter(r => r.id !== newRow.id);
          onUpdateTable({ ...current, rows });
          toast.success('已回滾卡片視圖新增行');
        } catch (e) {
          console.error('回滾卡片視圖新增行失敗:', e);
          toast.error('回滾卡片視圖新增行失敗');
        }
      },
      //source: '卡片視圖',
    });
  };

  const clearFilters = () => {
    setFilters({});
    setSearchTerm('');
  };

  // 批量操作函數
  const toggleRowSelection = (rowId: string) => {
    const newSelected = new Set(selectedRows);
    if (newSelected.has(rowId)) {
      newSelected.delete(rowId);
    } else {
      newSelected.add(rowId);
    }
    setSelectedRows(newSelected);
  };

  const toggleSelectAll = () => {
    if (selectedRows.size === filteredRows.length && filteredRows.length > 0) {
      setSelectedRows(new Set());
    } else {
      setSelectedRows(new Set(filteredRows.map(row => row.id)));
    }
  };

  const batchDelete = () => {
    if (!allowDataEdit) {
      toast.error('無權限刪除資料');
      return;
    }
    if (selectedRows.size === 0) {
      toast.error('請選擇要刪除的資料');
      return;
    }

    // 快照：刪除前的行資料
    const rowsToDelete = table.rows.filter(row => selectedRows.has(row.id));

    const updatedRows: Row[] = table.rows.filter(row => !selectedRows.has(row.id));
    onUpdateTable({ ...table, rows: updatedRows });
    setSelectedRows(new Set());
    toast.success(`已刪除 ${rowsToDelete.length} 筆資料`);

    onSetLastOperation?.({
      label: `批量刪除 | 刪除 ${rowsToDelete.length} 張卡片`,
      undo: async () => {
        try {
          const current = latestTableRef.current;
          const rows = [...current.rows, ...rowsToDelete];
          onUpdateTable({ ...current, rows });
          toast.success('已回滾卡片視圖批量刪除');
        } catch (e) {
          console.error('回滾卡片視圖批量刪除失敗:', e);
          toast.error('回滾卡片視圖批量刪除失敗');
        }
      },
      //source: '卡片視圖',
    });
  };

  const batchEdit = () => {
    if (!allowDataEdit) {
      toast.error('無權限編輯資料');
      return;
    }
    if (selectedRows.size === 0) {
      toast.error('請選擇要編輯的資料');
      return;
    }
    if (!batchEditColumn) {
      toast.error('請選擇要編輯的欄位');
      return;
    }

    const column = table.columns.find(col => col.id === batchEditColumn);
    if (!column) return;

    let processedValue: any = batchEditValue;
    if (column.type === 'number') {
      processedValue = parseFloat(batchEditValue) || 0;
    } else if (column.type === 'boolean') {
      processedValue = batchEditValue === 'true';
    }

    const updatedRows: Row[] = table.rows.map(row =>
      selectedRows.has(row.id)
        ? { ...row, [batchEditColumn]: processedValue }
        : row
    );

    // 快照：回滾需要的原始值集合 + 選擇的ID
    const revertMap: Record<string, any> = {};
    for (const r of table.rows) {
      if (selectedRows.has(r.id)) revertMap[r.id] = r[batchEditColumn];
    }
    const selectedIds = Array.from(selectedRows);

    onUpdateTable({ ...table, rows: updatedRows });
    setSelectedRows(new Set());
    setBatchEditColumn('');
    setBatchEditValue('');
    setIsBatchEditOpen(false);
    toast.success(`已更新 ${selectedIds.length} 筆資料`);

    // 註冊回滾：恢復批量編輯前值（僅還原選中行的該欄位）
    onSetLastOperation?.({
      label: `批量編輯 | 欄位「${column.name}」更新 ${selectedIds.length} 張卡片`,
      undo: async () => {
        try {
          const current = latestTableRef.current;
          const rows = current.rows.map(r =>
            selectedIds.includes(r.id) && Object.prototype.hasOwnProperty.call(revertMap, r.id)
              ? { ...r, [batchEditColumn]: revertMap[r.id] }
              : r
          );
          onUpdateTable({ ...current, rows });
          toast.success('已回滾卡片視圖批量編輯');
        } catch (e) {
          console.error('回滾卡片視圖批量編輯失敗:', e);
          toast.error('回滾卡片視圖批量編輯失敗');
        }
      },
      //source: '卡片視圖'
    });
  };

  const batchExport = () => {
    if (selectedRows.size === 0) {
      toast.error('請選擇要匯出的資料');
      return;
    }

    const selectedRowsData = table.rows.filter(row => selectedRows.has(row.id));
    
    try {
      // 准备Excel导出数据
      const worksheetData = [
        // 表头行
        table.columns.map(col => col.name),
        // 数据行
        ...selectedRowsData.map(row => 
          table.columns.map(col => {
            const value = row[col.id];
            // 处理不同类型的数据
            if (col.type === 'date' && value) {
              return new Date(value); // 确保日期格式正确
            }
            if (col.type === 'boolean') {
              return value ? '是' : '否';
            }
            if (col.type === 'file' && value) {
              return value.name || '文件';
            }
            return value || '';
          })
        )
      ];

      // 创建工作簿和工作表
      const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, `${table.name} (已选择)`);

      // 导出Excel文件
      const fileName = `${table.name.toLowerCase().replace(/\s+/g, '-')}-selected-${Date.now()}.xlsx`;
      XLSX.writeFile(workbook, fileName);
      toast.success(`成功导出 ${selectedRows.size} 行数据为Excel文件`);
    } catch (error) {
      console.error('Excel批量导出失败:', error);
      toast.error('Excel批量導出失敗，請重試');
    }
  };

  const batchDuplicate = () => {
    if (selectedRows.size === 0) {
      toast.error('請選擇要複製的資料');
      return;
    }

    const selectedRowsData = table.rows.filter(row => selectedRows.has(row.id));
    const duplicatedRows: Row[] = selectedRowsData.map(row => ({
      ...row,
      id: `${Date.now()}-${Math.random()}`,
    }));

    onUpdateTable({
      ...table,
      rows: [...table.rows, ...duplicatedRows]
    });

    setSelectedRows(new Set());
    toast.success(`已複製 ${selectedRowsData.length} 筆資料`);

    onSetLastOperation?.({
      label: `批量複製 | 複製 ${duplicatedRows.length} 張卡片`,
      undo: async () => {
        try {
          const current = latestTableRef.current;
          const rows = current.rows.filter(r => !duplicatedRows.some(d => d.id === r.id));
          onUpdateTable({ ...current, rows });
          toast.success('已回滾卡片視圖批量複製');
        } catch (e) {
          console.error('回滾卡片視圖批量複製失敗:', e);
          toast.error('回滾卡片視圖批量複製失敗');
        }
      },
      //source: '卡片視圖',
    });
  };

  const filteredRows = table.rows.filter(row => {
    // 搜尋篩選
    if (searchTerm) {
      const searchMatch = Object.values(row).some(value => {
        if (value && typeof value === 'object' && value.name) {
          // 對於檔案類型，搜尋檔案名稱
          return value.name.toLowerCase().includes(searchTerm.toLowerCase());
        }
        return String(value || '').toLowerCase().includes(searchTerm.toLowerCase());
      });
      if (!searchMatch) return false;
    }

    // 欄位篩選
    return Object.entries(filters).every(([filterKey, filterValue]) => {
      if (!filterValue || filterValue === '__all__') return true;
      
      // 檢查是否為範圍篩選（數字或日期）
      if (filterKey.endsWith('_min') || filterKey.endsWith('_start') || 
          filterKey.endsWith('_start') || filterKey.endsWith('_end')) {
        const columnId = filterKey.replace(/_min|_start|_end$/, '');
        const column = table.columns.find(col => col.id === columnId);
        const cellValue = row[columnId];
        
        if (!column || cellValue === null || cellValue === undefined) return true;
        
        if (column.type === 'number') {
          const numValue = parseFloat(cellValue);
          if (isNaN(numValue)) return true;
          
          if (filterKey.endsWith('_min')) {
            const minValue = parseFloat(filterValue);
            return isNaN(minValue) || numValue >= minValue;
          } else if (filterKey.endsWith('_max')) {
            const maxValue = parseFloat(filterValue);
            return isNaN(maxValue) || numValue <= maxValue;
          }
        } else if (column.type === 'date') {
          const dateValue = new Date(cellValue);
          const filterDate = new Date(filterValue);
          
          if (isNaN(dateValue.getTime()) || isNaN(filterDate.getTime())) return true;
          
          if (filterKey.endsWith('_start')) {
            return dateValue >= filterDate;
          } else if (filterKey.endsWith('_end')) {
            return dateValue <= filterDate;
          }
        }
        
        return true;
      }
      
      // 一般篩選
      const cellValue = row[filterKey];
      const column = table.columns.find(col => col.id === filterKey);
      
      if (!column) return true;
      
      if (column.type === 'boolean') {
        return String(cellValue) === filterValue;
      } else if (column.type === 'select') {
        return cellValue === filterValue;
      } else {
        // 文字類型篩選
        if (cellValue && typeof cellValue === 'object' && cellValue.name) {
          // 對於檔案類型，篩選檔案名稱
          return cellValue.name.toLowerCase().includes(filterValue.toLowerCase());
        }
        return String(cellValue || '').toLowerCase().includes(filterValue.toLowerCase());
      }
    });
  });

  const handleFileUpload = (file: File, onChange: (value: any) => void) => {
    if (!isAuthenticated()) { toast.error('未登入，禁止上傳'); return; }
    const url = URL.createObjectURL(file);
    onChange({ name: file.name, url, size: file.size, type: file.type });
  };

  const getSelectOptions = (column: any): string[] => {
    const opts = Array.isArray(column.options) ? column.options : [];
    return opts;
  };

  const renderFieldInput = (
    column: any,
    value: any,
    onChange: (value: any) => void,
    isEditing = false,
    onSave?: () => void
  ) => {
    const inputId = `${column.id}-${isEditing ? 'edit' : 'new'}`;

    const handleSaveIfEditing = () => {
      if (isEditing) {
        onSave?.();
      }
    };

    switch (column.type) {
      case 'boolean':
        return (
          <Checkbox
            id={inputId}
            checked={Boolean(value)}
            onCheckedChange={(v) => {
              onChange(Boolean(v));
              handleSaveIfEditing();
            }}
            className="h-4 w-4"
          />
        );

      case 'number':
        return (
          <Input
            id={inputId}
            type="number"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
            onBlur={handleSaveIfEditing}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveIfEditing();
            }}
            className="h-8"
            // 允许输入0和负数
            min={'-999999'}
          />
        );

      case 'date':
        return (
          <Input
            id={inputId}
            type="datetime-local"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            onBlur={handleSaveIfEditing}
            className="h-8"
          />
        );

      case 'url':
        return (
          <Input
            id={inputId}
            type="url"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            onBlur={handleSaveIfEditing}
            placeholder="https://example.com"
            className="h-8"
          />
        );

      case 'email':
        return (
          <Input
            id={inputId}
            type="email"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            onBlur={handleSaveIfEditing}
            placeholder="name@example.com"
            className="h-8"
          />
        );

      case 'phone':
        return (
          <Input
            id={inputId}
            type="tel"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            onBlur={handleSaveIfEditing}
            placeholder="0912-345-678"
            className="h-8"
          />
        );

      case 'file':
        return (
          <div className="flex items-center gap-2">
            <Input
              id={inputId}
              type="file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f, onChange);
              }}
              className="h-8"
            />
            {value?.url && (
              <a
                href={value.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-600 underline truncate max-w-[150px]"
                title={normalizeFileNameDisplay(value.name)}
              >
                {normalizeFileNameDisplay(value.name)}
              </a>
            )}
          </div>
        );

      case 'select': {
        const options = getSelectOptions(column);
        if (column.isMultiSelect) {
          const selectedValues: string[] = value ? (Array.isArray(value) ? value : [value]) : [];
          return (
            <div className="w-full">
              <div className="flex flex-col gap-2">
                {options.map((option: string, index: number) => {
                  const checked = selectedValues.includes(option);
                  return (
                    <div
                      key={option}
                      className={`flex items-center gap-2 p-2 rounded-md border cursor-pointer transition-colors ${checked ? 'bg-primary/10 border-primary/20' : 'hover:bg-muted'}`}
                      onClick={() => {
                        let next: string[];
                        if (checked) next = selectedValues.filter((v) => v !== option);
                        else next = [...selectedValues, option];
                        onChange(next);
                      }}
                    >
                      <Checkbox checked={checked} className="transition-all" />
                      <div className="flex items-center gap-2">
                        <div className={`w-3 h-3 rounded border ${getOptionColor(option, index)}`} />
                        {option}
                      </div>
                    </div>
                  );
                })}
              </div>
              {isEditing && (
                <div className="mt-2">
                  <Button size="sm" variant="outline" onClick={handleSaveIfEditing}>確認</Button>
                </div>
              )}
            </div>
          );
        }
        // 單選
        return (
          <div className="w-full">
            <Select
              value={String(value ?? '')}
              onValueChange={(v) => {
                onChange(v);
                handleSaveIfEditing();
              }}
            >
              <SelectTrigger className="h-8 w-full">
                <SelectValue placeholder="請選擇選項" />
              </SelectTrigger>
              <SelectContent>
                {options.map((option: string, index: number) => (
                  <SelectItem key={option} value={option}>
                    <div className="flex items-center gap-2">
                      <div className={`w-3 h-3 rounded border ${getOptionColor(option, index)}`} />
                      {option}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );
      }

      default:
        return (
          <Input
            id={inputId}
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value)}
            onBlur={handleSaveIfEditing}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveIfEditing();
            }}
            className="h-8"
          />
        );
    }
  };

  const renderFieldDisplay = (column: any, value: any) => {
    switch (column.type) {
      case 'boolean':
        return (
          <Checkbox checked={Boolean(value)} disabled />
        );
      case 'file':
        if (!value) return <span className="text-sm text-muted-foreground">無檔案</span>;
        return (
          <div className="flex items-center gap-2 text-sm">
            <File className="w-4 h-4 text-blue-500" />
            <a 
              href={value.url} 
              target="_blank" 
              rel="noopener noreferrer"
              className="text-blue-600 hover:text-blue-800 underline truncate max-w-[150px]"
              title={normalizeFileNameDisplay(value.name)}
            >
              {normalizeFileNameDisplay(value.name)}
            </a>
          </div>
        );
      case 'url':
        if (!value) return <span className="text-sm text-muted-foreground">無連結</span>;
        return (
          <div className="flex items-center gap-2 text-sm">
            <Link className="w-4 h-4 text-blue-500" />
            <a 
              href={value.startsWith('http') ? value : `https://${value}`}
              target="_blank" 
              rel="noopener noreferrer"
              className="text-blue-600 hover:text-blue-800 underline truncate max-w-[150px]"
            >
              {value}
            </a>
          </div>
        );
      case 'email':
        if (!value) return <span className="text-sm text-muted-foreground">無電子郵件</span>;
        return (
          <div className="flex items-center gap-2 text-sm">
            <Mail className="w-4 h-4 text-green-500" />
            <a 
              href={`mailto:${value}`}
              className="text-green-600 hover:text-green-800 underline"
            >
              {value}
            </a>
          </div>
        );
      case 'phone':
        if (!value) return <span className="text-sm text-muted-foreground">無電話號碼</span>;
        return (
          <div className="flex items-center gap-2 text-sm">
            <Phone className="w-4 h-4 text-purple-500" />
            <a 
              href={`tel:${value}`}
              className="text-purple-600 hover:text-purple-800 underline"
            >
              {value}
            </a>
          </div>
        );
      case 'date':
        if (!value) return <span className="text-sm text-muted-foreground">無日期時間</span>;
        // 处理日期类型，将T替换为空格
        return <span className="text-sm">{String(value).replace('T', ' ')}</span>;
      case 'select':
        if (!value) return <span className="text-sm text-muted-foreground italic">請選擇選項</span>;
        
        // 处理多选模式
        if (column.isMultiSelect && Array.isArray(value)) {
          if (value.length === 0) return <span className="text-sm text-muted-foreground italic">請選擇選項</span>;
          
          return (
            <div className="flex flex-wrap gap-1 mt-1">
              {value.map((selectedValue, i) => {
                const optionIndex = column.options?.indexOf(selectedValue) || 0;
                const colorClass = getOptionColor(selectedValue, optionIndex);
                return (
                  <span 
                    key={`${selectedValue}-${i}`} 
                    className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-medium border ${colorClass}`}
                  >
                    {selectedValue}
                  </span>
                );
              })}
            </div>
          );
        } else {
          // 单选模式
          const optionIndex = column.options?.indexOf(value) || 0;
          const colorClass = getOptionColor(value, optionIndex);
          
          return (
            <span className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-medium border ${colorClass}`}>
              {value}
            </span>
          );
        }
      default:
        return <span className="text-sm">{String(value || '')}</span>;
    }
  };

  return (
    <div className="space-y-4">
      {/* 搜尋和篩選區域 */}
      <div className="bg-muted/30 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* 搜尋框 */}
          <div className="relative flex-1 max-w-md sm:max-w-xl" style={{ minWidth: '200px' }}>
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="搜尋所有欄位..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 pr-8 h-10 bg-background"
            />
            {searchTerm && (
              <Button
                variant="ghost"
                size="sm"
                className="absolute right-1 top-1/2 transform -translate-y-1/2 p-1 h-auto hover:bg-muted"
                onClick={() => setSearchTerm('')}
              >
                <X className="w-3 h-3" />
              </Button>
            )}
          </div>

          {/* 篩選按鈕 */}
          <Dialog open={isFilterOpen} onOpenChange={setIsFilterOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Filter className="w-4 h-4 mr-2" />
                篩選
                {Object.values(filters).filter(Boolean).length > 0 && (
                  <span className="ml-1 bg-primary text-primary-foreground rounded-full w-5 h-5 text-xs flex items-center justify-center">
                    {Object.values(filters).filter(Boolean).length}
                  </span>
                )}
              </Button>
            </DialogTrigger>
            {/* 篩選按鈕裡的進階篩選功能 */}
             <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
              <DialogHeader className="flex-shrink-0">
                <DialogTitle className="flex items-center gap-2">
                  <Filter className="w-5 h-5 text-primary" />
                  進階篩選
                </DialogTitle>
              </DialogHeader>
              <div className="flex-1 overflow-y-auto px-1">
                <div className="space-y-6 py-4">
                {table.columns.map((column) => (
                  <div key={column.id} className="space-y-2">
                    <Label htmlFor={`filter-${column.id}`} className="text-sm font-medium text-foreground">
                      {column.name}
                    </Label>
                    <div className="space-y-2">
                      {(() => {
                        // 根據欄位類型提供不同的篩選控制項
                        if (column.type === 'boolean') {
                          return (
                            <Select 
                              value={filters[column.id] || '__all__'} 
                              onValueChange={(value) => setFilters(prev => ({
                                ...prev,
                                [column.id]: value === '__all__' ? '' : value
                              }))}
                            >
                              <SelectTrigger className="h-10">
                                <SelectValue placeholder="選擇布林值" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__all__">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-muted border" />
                                    全部
                                  </div>
                                </SelectItem>
                                <SelectItem value="true">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-green-500" />
                                    是
                                  </div>
                                </SelectItem>
                                <SelectItem value="false">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-red-500" />
                                    否
                                  </div>
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          );
                        } else if (column.type === 'select' && column.options) {
                          return (
                            <Select 
                              value={filters[column.id] || '__all__'} 
                              onValueChange={(value) => setFilters(prev => ({
                                ...prev,
                                [column.id]: value === '__all__' ? '' : value
                              }))}
                            >
                              <SelectTrigger className="h-10">
                                <SelectValue placeholder="選擇選項" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__all__">
                                  <div className="flex items-center gap-2">
                                    <div className="w-3 h-3 rounded border bg-muted" />
                                    全部
                                  </div>
                                </SelectItem>
                                {column.options.map((option, index) => (
                                  <SelectItem key={option} value={option}>
                                    <div className="flex items-center gap-2">
                                      <div className={`w-3 h-3 rounded border ${getOptionColor(option, index)}`} />
                                      {option}
                                    </div>
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          );
                        } else if (column.type === 'number') {
                          return (
                            <div className="space-y-2">
                              <div className="text-xs text-muted-foreground">數值範圍</div>
                              <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">最小值</Label>
                                  <Input
                                    type="number"
                                    placeholder="0"
                                    value={filters[`${column.id}_min`] || ''}
                                    onChange={(e) => setFilters(prev => ({
                                      ...prev,
                                      [`${column.id}_min`]: e.target.value
                                    }))}
                                    className="h-10"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">最大值</Label>
                                  <Input
                                    type="number" 
                                    placeholder="999"
                                    value={filters[`${column.id}_max`] || ''}
                                    onChange={(e) => setFilters(prev => ({
                                      ...prev,
                                      [`${column.id}_max`]: e.target.value
                                    }))}
                                    className="h-10"
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        } else if (column.type === 'date') {
                          return (
                            <div className="space-y-2">
                              <div className="text-xs text-muted-foreground">日期時間範圍</div>
                              <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">起始日期時間</Label>
                                  <Input
                                    type="datetime-local"
                                    value={filters[`${column.id}_start`] || ''}
                                    onChange={(e) => setFilters(prev => ({
                                      ...prev,
                                      [`${column.id}_start`]: e.target.value
                                    }))}
                                    className="h-10"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs text-muted-foreground">結束日期時間</Label>
                                  <Input
                                    type="datetime-local"
                                    value={filters[`${column.id}_end`] || ''}
                                    onChange={(e) => setFilters(prev => ({
                                      ...prev,
                                      [`${column.id}_end`]: e.target.value
                                    }))}
                                    className="h-10"
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        } else {
                          // 預設為文字搜尋（適用於 text, email, phone, url, file）
                          return (
                            <div className="space-y-1">
                              <Input
                                id={`filter-${column.id}`}
                                placeholder={`搜尋 ${column.name}...`}
                                value={filters[column.id] || ''}
                                onChange={(e) => setFilters(prev => ({
                                  ...prev,
                                  [column.id]: e.target.value
                                }))}
                                type={
                                  column.type === 'email' ? 'email' :
                                  column.type === 'phone' ? 'tel' :
                                  column.type === 'url' ? 'url' : 'text'
                                }
                                className="h-10"
                              />
                            </div>
                          );
                        }
                      })()}
                    </div>
                  </div>
                ))}
                </div>
              </div>
              
              {/* 底部按鈕區域 - 固定在底部 */}
              <div className="flex-shrink-0 border-t border-border p-4">
                <div className="flex gap-3">
                  <Button 
                    onClick={clearFilters} 
                    variant="outline" 
                    className="flex-1 h-11"
                    disabled={Object.values(filters).every(v => !v)}
                  >
                    <X className="w-4 h-4 mr-2" />
                    清除篩選
                  </Button>
                  <Button 
                    onClick={() => setIsFilterOpen(false)} 
                    className="flex-1 h-11"
                  >
                    <CheckSquare className="w-4 h-4 mr-2" />
                    套用篩選
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {/* 清除所有篩選 */}
          {(searchTerm || Object.values(filters).some(Boolean)) && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="w-4 h-4 mr-2" />
              清除全部
            </Button>
          )}
        </div>

        {/* 作用中的篩選顯示 */}
        {(searchTerm || Object.values(filters).some(Boolean)) && (
          <div className="flex flex-wrap gap-2 text-sm text-muted-foreground">
            {searchTerm && (
              <span className="bg-muted px-2 py-1 rounded flex items-center gap-1">
                搜尋: "{searchTerm}"
                <Button
                  variant="ghost"
                  size="sm"
                  className="p-0 h-auto ml-1"
                  onClick={() => setSearchTerm('')}
                >
                  <X className="w-3 h-3" />
                </Button>
              </span>
            )}
            {Object.entries(filters).map(([filterKey, value]) => {
              if (!value) return null;
              
              // 處理範圍篩選的顯示
              if (filterKey.endsWith('_min') || filterKey.endsWith('_start')) {
                const columnId = filterKey.replace(/_min|_start$/, '');
                const column = table.columns.find(col => col.id === columnId);
                const maxKey = filterKey.replace(/_min$/, '_max').replace(/_start$/, '_end');
                const maxValue = filters[maxKey];
                
                if (!column) return null;
                
                const label = filterKey.endsWith('_min') ? '最小' : '起始';
                const rangeLabel = maxValue ? ` - ${maxValue}` : '';
                
                return (
                  <span key={filterKey} className="bg-muted px-2 py-1 rounded flex items-center gap-1">
                    {column.name} {label}: {value}{rangeLabel}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="p-0 h-auto ml-1"
                      onClick={() => {
                        setFilters(prev => {
                          const newFilters = { ...prev };
                          delete newFilters[filterKey];
                          if (maxValue) delete newFilters[maxKey];
                          return newFilters;
                        });
                      }}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </span>
                );
              } else if (filterKey.endsWith('_max') || filterKey.endsWith('_end')) {
                // 跳過 max/end 標籤，因為它們已經在 min/start 中處理了
                const minKey = filterKey.replace(/_max$/, '_min').replace(/_end$/, '_start');
                if (filters[minKey]) return null;
                
                const columnId = filterKey.replace(/_max|_end$/, '');
                const column = table.columns.find(col => col.id === columnId);
                if (!column) return null;
                
                const label = filterKey.endsWith('_max') ? '最大' : '結束';
                
                return (
                  <span key={filterKey} className="bg-muted px-2 py-1 rounded flex items-center gap-1">
                    {column.name} {label}: {value}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="p-0 h-auto ml-1"
                      onClick={() => setFilters(prev => ({ ...prev, [filterKey]: '' }))}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </span>
                );
              } else {
                // 一般篩選
                const column = table.columns.find(col => col.id === filterKey);
                if (!column) return null;
                
                return (
                  <span key={filterKey} className="bg-muted px-2 py-1 rounded flex items-center gap-1">
                    {column.name}: "{value}"
                    <Button
                      variant="ghost"
                      size="sm"
                      className="p-0 h-auto ml-1"
                      onClick={() => setFilters(prev => ({ ...prev, [filterKey]: '' }))}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </span>
                );
              }
            })}
          </div>
        )}
      </div>

      {/* 批量操作工具列 */}
      {selectedRows.size > 0 && (
        <div className="bg-primary/10 border border-primary/20 rounded-lg p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-primary">
                已選擇 {selectedRows.size} 筆資料
              </span>
              <div className="flex items-center gap-2">
                <Dialog open={isBatchEditOpen} onOpenChange={setIsBatchEditOpen}>
                  <DialogTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Edit className="w-4 h-4 mr-2" />
                      批量編輯
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>批量編輯資料</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div>
                        <Label>選擇要編輯的欄位</Label>
                        <Select value={batchEditColumn} onValueChange={setBatchEditColumn}>
                          <SelectTrigger>
                            <SelectValue placeholder="選擇欄位" />
                          </SelectTrigger>
                          <SelectContent>
                            {table.columns.map(column => (
                              <SelectItem key={column.id} value={column.id}>
                                {column.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {batchEditColumn && (
                        <div>
                          <Label>新值</Label>
                          {(() => {
                            const column = table.columns.find(col => col.id === batchEditColumn);
                            if (!column) return null;

                            if (column.type === 'boolean') {
                              return (
                                <Select value={batchEditValue} onValueChange={setBatchEditValue}>
                                  <SelectTrigger>
                                    <SelectValue placeholder="選擇值" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="true">是</SelectItem>
                                    <SelectItem value="false">否</SelectItem>
                                  </SelectContent>
                                </Select>
                              );
                            } else if (column.type === 'select' && column.options) {
                              return (
                                <Select value={batchEditValue} onValueChange={setBatchEditValue}>
                                  <SelectTrigger>
                                    <SelectValue placeholder="選擇選項" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {column.options.map((option, index) => (
                                      <SelectItem key={option} value={option}>
                                        <div className="flex items-center gap-2">
                                          <div className={`w-3 h-3 rounded border ${getOptionColor(option, index)}`} />
                                          {option}
                                        </div>
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              );
                            } else {
                              return (
                                <Input
                                  value={batchEditValue}
                                  onChange={(e) => setBatchEditValue(e.target.value)}
                                  placeholder="輸入新值"
                                  type={
                                    column.type === 'number' ? 'number' :
                                    column.type === 'date' ? 'datetime-local' :
                                    column.type === 'email' ? 'email' :
                                    column.type === 'phone' ? 'tel' :
                                    column.type === 'url' ? 'url' : 'text'
                                  }
                                />
                              );
                            }
                          })()}
                        </div>
                      )}
                      <div className="flex gap-2 pt-2">
                        <Button onClick={() => setIsBatchEditOpen(false)} variant="outline" className="flex-1">
                          取消
                        </Button>
                        <Button onClick={batchEdit} className="flex-1" disabled={!batchEditColumn}>
                          套用變更
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>

                <Button variant="outline" size="sm" onClick={batchDuplicate}>
                  <Copy className="w-4 h-4 mr-2" />
                  複製
                </Button>

                <Button variant="outline" size="sm" onClick={batchExport}>
                  <Download className="w-4 h-4 mr-2" />
                  匯出選中
                </Button>

                <Button variant="destructive" size="sm" onClick={batchDelete}>
                  <Trash2 className="w-4 h-4 mr-2" />
                  刪除選中
                </Button>
              </div>
            </div>
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setSelectedRows(new Set())}
            >
              <X className="w-4 h-4 mr-2" />
              取消選擇
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Dialog open={isAddRowOpen} onOpenChange={setIsAddRowOpen}>
            <DialogTrigger asChild>
              <Button size="sm">
                <Plus className="w-4 h-4 mr-2" />
                新增卡片
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md max-h-[80vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>新增卡片</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                {table.columns.map((column) => (
                  <div key={column.id}>
                    {renderFieldInput(
                      column,
                      newRowValues[column.id],
                      (value) => setNewRowValues({ ...newRowValues, [column.id]: value })
                    )}
                  </div>
                ))}
                <div className="flex gap-2 pt-4">
                  <Button onClick={addNewRow} className="flex-1">
                    新增卡片
                  </Button>
                  <Button variant="outline" onClick={() => setIsAddRowOpen(false)} className="flex-1">
                    取消
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {filteredRows.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={toggleSelectAll}
            >
              {selectedRows.size === filteredRows.length && filteredRows.length > 0 ? (
                <>
                  <CheckSquare className="w-4 h-4 mr-2" />
                  取消全選
                </>
              ) : (
                <>
                  <Square className="w-4 h-4 mr-2" />
                  全選
                </>
              )}
            </Button>
          )}
        </div>
        
        <span className="text-sm text-muted-foreground">
          顯示 {filteredRows.length} / {table.rows.length} 筆資料
        </span>
      </div>

      {filteredRows.length === 0 && table.rows.length > 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <div className="space-y-2">
              <Search className="w-8 h-8 mx-auto text-muted-foreground/50" />
              <p className="text-muted-foreground">找不到符合條件的資料</p>
              <Button variant="outline" size="sm" onClick={clearFilters}>
                清除篩選條件
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : filteredRows.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-muted-foreground">{allowDataEdit ? '尚無資料。點擊「新增卡片」開始輸入資料。' : '尚無資料。'}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {filteredRows.map((row) => (
            <Card key={row.id} className={`relative group transition-all w-full max-w-md ${selectedRows.has(row.id) ? 'ring-2 ring-primary bg-primary/5' : ''}`}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 flex-1">
                    <button
                      onClick={() => toggleRowSelection(row.id)}
                      className="p-1 hover:bg-muted rounded opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      {selectedRows.has(row.id) ? (
                        <CheckSquare className="w-4 h-4 text-primary" />
                      ) : (
                        <Square className="w-4 h-4 text-muted-foreground" />
                      )}
                    </button>
                    <CardTitle className="text-base">
                      {normalizeTextDisplay(row[table.columns[0]?.id] || '未命名')}
                    </CardTitle>
                  </div>
                  {allowDataEdit && (
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {editingRow === row.id ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={saveEdit}>
                          儲存
                        </Button>
                        <Button size="sm" variant="ghost" onClick={cancelEdit}>
                          取消
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => startEditRow(row)}
                        >
                          <Edit className="w-3 h-3" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => deleteRow(row.id)}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </>
                    )}
                  </div>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-3 overflow-hidden">
                  {table.columns.slice(1).map((column) => (
                    <div key={column.id} className="space-y-1">
                      <Label className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                        {column.name}
                      </Label>
                      <div className="overflow-hidden">
                        {editingRow === row.id ? (
                          renderFieldInput(
                            column,
                            editValues[column.id],
                            (value) => setEditValues({ ...editValues, [column.id]: value }),
                            true,
                            () => saveEdit()
                          )
                        ) : (
                          <div className="overflow-hidden">
                            {renderFieldDisplay(column, row[column.id])}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {table.rowsHasMore && (
        <div className="mt-6">
          <Button
            variant="outline"
            size="sm"
            onClick={onLoadMoreRows}
            className="w-full"
            disabled={!onLoadMoreRows || table.rowsLoading}
          >
            {table.rowsLoading ? '載入中…' : '載入更多'}
          </Button>
        </div>
      )}
      
      {allowDataEdit && (
        <div className="mt-6">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsAddRowOpen(true)}
            className="w-full"
          >
            <Plus className="w-4 h-4 mr-2" />
            新增卡片
          </Button>
        </div>
      )}
    </div>
  );
}

// ...
// ...
// (移除文件末尾誤插入的 editContainerRef 和 useEffect 區塊)
// ...
