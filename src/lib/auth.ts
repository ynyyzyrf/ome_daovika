// 定义用户信息接口
export interface UserInfo {
  id: string;
  user_id: string;      // 用户ID
  name: string;         // 姓名
  nickname: string;     // 英文名
  email?: string;       // 邮箱
  mobile?: string;      // 手机号
  employee_id?: string; // 员工编号
  company_id: string;   // 公司ID
  company_name: string; // 公司
  department_id: string; // 部门ID
  department_name: string; // 部门
  group_id: string;     // 小组ID
  group_name: string;   // 小组
  position_id: string;  // 职位ID
  position_name: string; // 职位
  supervisor_id: string; // 上级ID
  supervisor_name: string; // 上级
  supervisor_nickname: string; // 上级英文名
  role?: string;        // 角色
  permissions?: string[]; // 权限列表
  foundation_user_role?: string; // 基础用户角色
  foundation_user_permissions?: string[]; // 基础用户权限
  admin_login_method?: string; // 登录方式
  [key: string]: any;   // 索引签名，支持其他可能的字段
}

const LOCAL_TOKEN_KEY = 'token';
const EXTERNAL_TOKEN_KEY = 'external_token';
const DEFAULT_EXTERNAL_EMPLOYEE_INFO_URL = 'https://api.tlentlink.com/api/user/employee-info';

function normalizeBaseUrl(v: unknown): string {
  return String(v || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().replace(/\/$/, '');
}

function buildExternalEmployeeInfoUrl(): string {
  const base = normalizeBaseUrl((import.meta as any)?.env?.VITE_EXTERNAL_API_BASE);
  const endpoint = String((import.meta as any)?.env?.VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT || '/api/user/employee-info');
  if (!endpoint) return '';
  if (endpoint.startsWith('http')) return endpoint;
  if (!base) return '';
  return `${base}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
}

function buildExternalTokenUrl(): string {
  const base = normalizeBaseUrl(import.meta.env.VITE_APP_AUTHORIZATION_API);
  if (!base) return '';
  return `${base}/connect/token`;
}

export function getExternalTokenUrlForDebug(): string {
  return buildExternalTokenUrl();
}

// 定义错误类型
export interface AuthError extends Error {
  statusCode?: number;
  isAuthenticationError?: boolean;
}

// 创建统一的存储服务
const storageService = {
  // 设置值到两个存储
  setItem(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch (e) { console.warn('Failed to save to localStorage:', e); }
    try { sessionStorage.setItem(key, value); } catch (e) { console.warn('Failed to save to sessionStorage:', e); }
  },
  
  // 获取值，优先从sessionStorage
  getItem(key: string): string | null {
    try { return sessionStorage.getItem(key) || localStorage.getItem(key); } catch (e) { console.warn('Failed to get from storage:', e); return null; }
  },
  
  // 移除值
  removeItem(key: string): void {
    try { localStorage.removeItem(key); } catch (e) { console.warn('Failed to remove from localStorage:', e); }
    try { sessionStorage.removeItem(key); } catch (e) { console.warn('Failed to remove from sessionStorage:', e); }
  },
  
  // 清除所有认证相关数据
  clearAuthData(): void {
    const authKeys = [
      'userInfo',
      'currentUserName',
      LOCAL_TOKEN_KEY,
      EXTERNAL_TOKEN_KEY,
      'token_expiry_timestamp',
      'last_token_check',
      'last_api_error',
      'oidc_access_token',
      'oidc_refresh_token',
      'oidc_state',
      'oidc_verifier',
      'oidc_return_to',
      'admin_login_method',
    ];
    authKeys.forEach(key => this.removeItem(key));
  },
  
  // 同步localStorage和sessionStorage的数据
  syncStorage(): void {
    try {
      // 优先从sessionStorage同步到localStorage
      const keys = [
        'userInfo',
        'currentUserName',
        LOCAL_TOKEN_KEY,
        EXTERNAL_TOKEN_KEY,
        'token_expiry_timestamp',
        'last_token_check',
        'last_api_error',
      ];
      
      keys.forEach(key => {
        const sessionValue = sessionStorage.getItem(key);
        const localValue = localStorage.getItem(key);
        
        // 如果sessionStorage有值但localStorage没有，同步过去
        if (sessionValue && !localValue) {
          localStorage.setItem(key, sessionValue);
          console.log(`Synced ${key} from sessionStorage to localStorage`);
        }
        // 如果localStorage有值但sessionStorage没有，同步过去
        else if (localValue && !sessionValue) {
          sessionStorage.setItem(key, localValue);
          console.log(`Synced ${key} from localStorage to sessionStorage`);
        }
      });
    } catch (error) {
      console.error('Failed to sync storage:', error);
    }
  }
};

// 解析JWT token，提取其中的信息
// 注意：如果token不是JWT格式，返回null（这是正常的，因为可能是 opaquetoken）
function parseToken(token: string): any | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  
  try {
    const tokenParts = token.split('.');
    if (tokenParts.length !== 3) {
      // 不是JWT格式，可能是opaque token，这是正常的
      return null;
    }
    
    // 处理URL安全的base64编码（填充等问题）
    const base64Url = tokenParts[1];
    if (!base64Url) {
      return null;
    }
    
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + (4 - base64.length % 4) % 4, '=');
    
    const decoded = JSON.parse(atob(padded));
    return decoded;
  } catch (error) {
    // 解析失败是正常的，可能是opaque token
    return null;
  }
}

// 检查token是否有效（未过期）
// 注意：对于非JWT格式的token（不透明token），我们假设它有效，让API来验证
export function isTokenValid(token: string): boolean {
  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    return false;
  }
  
  try {
    const decoded = parseToken(token);
    
    // 如果token不是JWT格式（无法解析），假设它是有效的不透明token
    // 让HRSaaS API来验证它的有效性
    if (!decoded) {
      console.log('Token is not a JWT format (likely an opaque token), will validate via API');
      return true; // 假设有效，让API验证
    }
    
    // 检查token是否有过期时间
    if (!decoded.exp) {
      console.warn('Token does not contain expiration time (exp) field');
      return true; // 保守处理：没有过期时间的token视为有效
    }
    
    // 计算token过期时间（考虑1分钟的缓冲时间）
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = decoded.exp - 60; // 提前1分钟过期，避免边界问题
    
    const isValid = now < expiresAt;
    
    if (!isValid) {
      console.log('Token expired:', {
        now: new Date(now * 1000).toISOString(),
        expiresAt: new Date(expiresAt * 1000).toISOString()
      });
    }
    
    return isValid;
  } catch (error) {
    console.error('Failed to check token validity:', error);
    // 即使解析失败，也假设token有效，让API来验证
    console.log('Token validation error, assuming valid and will verify via API');
    return true;
  }
}

// 获取token过期时间戳
export function getTokenExpiry(token: string): number | null {
  try {
    const decoded = parseToken(token);
    if (!decoded || !decoded.exp) {
      return null;
    }
    
    return decoded.exp * 1000; // 转换为毫秒
  } catch (error) {
    console.error('Failed to get token expiry time:', error);
    return null;
  }
}

// 保存token及过期信息
export function saveTokenWithExpiry(token: string): void {
  // 保存token本身
  storageService.setItem(LOCAL_TOKEN_KEY, token);
  
  // 保存过期时间戳
  const expiry = getTokenExpiry(token);
  if (expiry) {
    storageService.setItem('token_expiry_timestamp', String(expiry));
  } else {
    storageService.removeItem('token_expiry_timestamp');
  }
  
  // 记录最后检查时间
  storageService.setItem('last_token_check', String(Date.now()));
}

// 检查存储中的token是否有效
export function isStoredTokenValid(): boolean {
  try {
    // 获取token
    const token = storageService.getItem(LOCAL_TOKEN_KEY);
    if (!token) {
      return false;
    }

    const decoded = parseToken(token);
    const isJwtWithExp = !!decoded && typeof decoded.exp === 'number';
    
    // 获取最后检查时间，避免频繁检查（每60秒检查一次）
    const lastCheckStr = storageService.getItem('last_token_check');
    const now = Date.now();
    
    if (lastCheckStr) {
      const lastCheck = parseInt(lastCheckStr, 10);
      if (now - lastCheck < 60000) { // 60秒内不重复检查
        // 如果有缓存的过期时间，检查是否已过期
        const expiryStr = storageService.getItem('token_expiry_timestamp');
        if (expiryStr && isJwtWithExp) {
          const expiry = parseInt(expiryStr, 10);
          const isValid = now < expiry - 60000; // 提前1分钟过期
          return isValid;
        }
        if (expiryStr && !isJwtWithExp) {
          storageService.removeItem('token_expiry_timestamp');
        }
      }
    }
    
    // 进行实际的token有效性检查
    const isValid = isTokenValid(token);
    
    // 更新最后检查时间
    storageService.setItem('last_token_check', String(now));
    
    return isValid;
  } catch (error) {
    console.error('Failed to check stored token validity:', error);
    return false;
  }
}

// 初始化时同步存储
try {
  storageService.syncStorage();
} catch (error) {
  console.error('Error during storage initialization:', error);
}

// 清除认证令牌
// 当token无效或过期时调用此函数
export const clearAuthToken = (reason?: string): void => {
  try {
    // 记录清除原因
    if (reason) {
      console.log(`Clearing authentication tokens: ${reason}`);
    }
    
    storageService.clearAuthData();
    console.log('Authentication tokens and user info cleared due to invalid token');
    
    // 触发认证清除事件
    window.dispatchEvent(new CustomEvent('auth_cleared', { detail: { reason } }));
  } catch (error) {
    console.error('Failed to clear authentication tokens:', error);
  }
};

// 从HRSaaS获取用户信息（带重试机制和增强错误处理）
export const fetchUserInfoFromHRSaaS = async (token: string, maxRetries = 2): Promise<UserInfo | null> => {
  // 检查token是否存在
  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    console.error('Failed to fetch user info from HRSaaS: No token provided');
    return null;
  }
  
  // 对于JWT token，检查是否过期；对于opaque token，让API来验证
  const tokenValid = isTokenValid(token);
  if (!tokenValid) {
    console.error('Failed to fetch user info from HRSaaS: Token appears to be invalid or expired');
    // 注意：对于opaque token，isTokenValid可能返回true，所以这里主要是检查JWT token
    // 如果API返回401，我们会在下面处理
  }
  
  let retries = 0;
  
  // 重试循环
  while (retries <= maxRetries) {
    try {
      // 检查token是否为空
      if (!token) {
        console.warn('fetchUserInfoFromHRSaaS: No token provided');
        return null;
      }
      
      // 配置请求头，添加认证token
      const headers = {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
      
      // 添加请求超时控制
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000); // 15秒超时
      
      const url = buildExternalEmployeeInfoUrl() || DEFAULT_EXTERNAL_EMPLOYEE_INFO_URL;
      if (!url) return null;

      const lang = String(localStorage.getItem('VITE_APP_LANGUAGE') || (import.meta as any)?.env?.VITE_APP_LANGUAGE || '');
      const tenantId = String(localStorage.getItem('VITE_APP_TENANT_ID') || (import.meta as any)?.env?.VITE_APP_TENANT_ID || '');
      const platform = String(localStorage.getItem('VITE_APP_PLATFORM') || (import.meta as any)?.env?.VITE_APP_PLATFORM || '');

      if (lang) {
        headers['language'] = lang;
        headers['Accept-Language'] = lang;
      }
      if (tenantId) headers['tenant-id'] = tenantId;
      if (platform) headers['platform'] = platform;

      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal
      });
      
      clearTimeout(timeoutId); // 清除超时定时器
      
      // 检查响应状态
      if (!response.ok) {
        const status = response.status;
        const errorText = await response.text().catch(() => '');
        
        // 缓存错误信息到本地存储，便于调试
        try {
          storageService.setItem('last_api_error', JSON.stringify({
            code: status,
            message: errorText,
            timestamp: Date.now()
          }));
        } catch (e) {
          console.warn('Failed to cache error info:', e);
        }
        
        // 特别处理401错误
        if (status === 401) {
          console.error('Authentication failed: Invalid or expired token', { errorText });
          clearAuthToken('authentication failed');
          // 触发token过期事件
          window.dispatchEvent(new CustomEvent('token_expired'));
          return null; // 401错误不需要重试
        }
        
        // 其他错误，根据状态码决定是否重试
        console.error(`Failed to fetch user info: HTTP ${status}`, { errorText });
        
        // 对于服务器错误(5xx)，可以重试
        if (status >= 500 && retries < maxRetries) {
          retries++;
          const waitTime = Math.min(1000 * Math.pow(2, retries - 1), 5000); // 指数退避，最多等待5秒
          console.log(`Retrying fetch (${retries}/${maxRetries}) after ${waitTime}ms`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          continue;
        }
        
        return null;
      }
      
      // 解析响应数据
      const data = await response.json();
      
      // 检查响应格式：应该是 { message: string, data: object }（根据PRD文档）
      if (!data || typeof data !== 'object') {
        console.warn('Invalid HRSaaS API response format: expected an object');
        return null;
      }
      
      // 检查响应消息
      if (data.message && data.message !== 'success') {
        console.warn('HRSaaS API returned non-success message:', data.message);
        // 如果message是"unauthorized"或其他错误，返回null
        if (data.message === 'unauthorized' || data.message.toLowerCase().includes('error') || data.message.toLowerCase().includes('fail')) {
          console.error('HRSaaS API error:', data.message);
          return null;
        }
      }
      
      // 从data.data中获取用户数据（根据PRD文档，响应格式为 { message: string, data: object }）
      const userData = data.data || data;
      if (!userData || typeof userData !== 'object') {
        console.warn('Invalid user data format from HRSaaS: data field is missing or not an object');
        console.warn('Full response:', JSON.stringify(data, null, 2));
        return null;
      }
      
      // 构建统一格式的用户信息对象
      // 字段映射：PRD中的字段名 -> UserInfo接口字段名
      // PRD字段：userId, employeeId, name, department, position, managerName, managerId
      const userInfo: UserInfo = {
        id: String(userData.userId || userData.employeeId || userData.id || 'unknown'),
        user_id: String(userData.userId || userData.employeeId || userData.id || 'unknown'),
        name: String(userData.name || 'Unknown'),
        nickname: String(userData.nickname || userData.name || (userData.email ? userData.email.split('@')[0] : null) || userData.userId || userData.employeeId || 'unknown'),
        company_id: String(userData.company_id || userData.companyId || userData.id || 'unknown'),
        company_name: String(userData.company_name || userData.company || 'Unknown'),
        department_id: String(userData.department_id || userData.departmentId || 'unknown'),
        department_name: String(userData.department_name || userData.department || 'Unknown'),
        group_id: String(userData.group_id || userData.groupId || 'unknown'),
        group_name: String(userData.group_name || userData.group || 'Unknown'),
        position_id: String(userData.position_id || userData.positionId || 'unknown'),
        position_name: String(userData.position_name || userData.position || 'Unknown'),
        supervisor_id: String(userData.supervisor_id || userData.managerId || 'unknown'),
        supervisor_name: String(userData.supervisor_name || userData.managerName || userData.manager_name || 'Unknown'),
        supervisor_nickname: String(userData.supervisor_nickname || userData.managerName || userData.manager_name || userData.supervisor || 'Unknown'),
        admin_login_method: userData.admin_login_method || 'oidc',
        email: String(userData.email || 'unknown@example.com'),
        foundation_user_role: userData.foundation_user_role || 'user',
        foundation_user_permissions: userData.foundation_user_permissions || []
      };
      
      // 数据完整性验证
      if (!userInfo.nickname || userInfo.nickname === 'unknown') {
        console.warn('User nickname is missing or invalid', { userId: userInfo.id });
      }
      
      // 存储用户信息
      try {
        storageService.setItem('userInfo', JSON.stringify(userInfo));
        storageService.setItem('currentUserName', userInfo.nickname || userInfo.name);
        
        // 保存token及过期信息
        storageService.setItem(EXTERNAL_TOKEN_KEY, token);
        
        console.log('User information successfully fetched and stored', { userId: userInfo.id, userName: userInfo.nickname });
      } catch (storageError) {
        console.warn('Failed to store user info:', storageError);
      }
      
      // 同步存储确保一致性
      storageService.syncStorage();
      
      return userInfo;
      
    } catch (error) {
      // 缓存错误信息到本地存储
      try {
        const errorInfo = error.name === 'AbortError' ? {
          code: 'timeout',
          message: 'Request timeout after 15 seconds',
          timestamp: Date.now()
        } : {
          code: 'network_error',
          message: error instanceof Error ? error.message : String(error),
          timestamp: Date.now()
        };
        storageService.setItem('last_api_error', JSON.stringify(errorInfo));
      } catch (e) {
        console.warn('Failed to cache error info:', e);
      }
      
      // 处理不同类型的错误
      if (error.name === 'AbortError') {
        console.error('Fetch user info request timed out');
      } else {
        console.error('Error fetching user info from HRSaaS:', error);
      }
      
      // 网络错误可以重试
      if (retries < maxRetries) {
        retries++;
        const waitTime = Math.min(1000 * Math.pow(2, retries - 1), 5000);
        console.log(`Retrying fetch after network error (${retries}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        continue;
      }
      
      return null;
    }
  }
  
  // 达到最大重试次数
  console.error(`Failed to fetch user info after ${maxRetries} retries`);
  return null;
};

// 获取用户信息
export const getUserInfo = (): UserInfo | null => {
  try {
    const userInfoStr = storageService.getItem('userInfo');
    if (!userInfoStr) return null;
    
    return JSON.parse(userInfoStr) as UserInfo;
  } catch (error) {
    console.error('Error getting user info:', error);
    return null;
  }
};

// 检查用户是否已认证
export const isAuthenticated = (): boolean => {
  try {
    const userInfo = storageService.getItem('userInfo');
    const user1 = storageService.getItem('currentUserName');
    
    const isAuth = !!(userInfo || user1);
    
    if (!isAuth && storageService.getItem(LOCAL_TOKEN_KEY)) {
      // 如果有token但没有用户信息，可能是数据不一致
      console.warn('Authentication inconsistency: token exists but no user info');
    }
    
    return isAuth;
  } catch (error) {
    console.error('Error checking authentication status:', error);
    return false;
  }
};

// 用户登出
export const logout = (reason?: string): void => {
  try {
    // 清除认证数据
    clearAuthToken(reason || 'user initiated logout');
    console.log('User logged out');
    
    // 刷新页面以清除内存中的状态
    window.location.reload();
  } catch (error) {
    console.error('Error during logout:', error);
  }
};

export function getLocalToken(): string {
  return storageService.getItem(LOCAL_TOKEN_KEY) || '';
}

export function getExternalToken(): string {
  return storageService.getItem(EXTERNAL_TOKEN_KEY) || '';
}

export type ExternalPasswordTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  [k: string]: any;
};

export async function exchangeExternalPasswordToken(username: string, password: string): Promise<ExternalPasswordTokenResponse> {
  const url = buildExternalTokenUrl();
  if (!url) {
    throw new Error('external_authorization_api_not_configured');
  }

  const clientId = String((import.meta as any)?.env?.VITE_APP_PASSWORD_FLOW_APP_ID || '');
  const clientSecret = String((import.meta as any)?.env?.VITE_APP_PASSWORD_FLOW_APP_SECRET || '');
  const scopes = String((import.meta as any)?.env?.VITE_APP_PASSWORD_FLOW_SCOPES || '');

  const params = new URLSearchParams();
  params.append('grant_type', 'password');
  if (clientId) params.append('client_id', clientId);
  if (clientSecret) params.append('client_secret', clientSecret);
  params.append('username', username);
  params.append('password', password);
  if (scopes) params.append('scope', scopes);

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const err = new Error('external_token_request_failed') as AuthError;
    err.statusCode = resp.status;
    (err as any).data = data;
    throw err;
  }
  return data || {};
}

export async function devPasswordLogin(username: string, password: string): Promise<{ username: string }> {
  const resp = await fetch('/api/auth/dev/password_login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.access_token) {
    const err = new Error('dev_password_login_failed') as AuthError;
    err.statusCode = resp.status;
    (err as any).data = data;
    throw err;
  }
  const u = String(username || '').trim();
  storageService.setItem('currentUserName', u);
  storageService.setItem('userInfo', JSON.stringify({ nickname: u, name: u, role: u === 'admin' ? 'admin' : 'user', permissions: u === 'admin' ? ['admin.manage'] : [] }));
  return { username: u };
}

export async function loginWithPasswordFlow(username: string, password: string): Promise<{ externalToken: string; userInfo: UserInfo | null }> {
  const external = await exchangeExternalPasswordToken(username, password);
  const externalToken = String(external?.access_token || '');
  if (!externalToken) {
    throw new Error('external_access_token_missing');
  }
  storageService.setItem(EXTERNAL_TOKEN_KEY, externalToken);
  const userInfo = await fetchUserInfoFromHRSaaS(externalToken).catch(() => null);
  return { externalToken, userInfo };
}

// 检查权限（简化实现，移除foundation相关逻辑）
export const hasPermission = (permission: string): boolean => {
  try {
    const info = getUserInfo();
    const perms = (info?.foundation_user_permissions || info?.permissions || []) as any;
    if (!Array.isArray(perms)) return false;
    return perms.includes(permission);
  } catch (error) {
    console.error('Error checking permission:', error);
    return false;
  }
};

// 获取用户角色（简化实现，移除foundation相关逻辑）
export const getUserRole = (): string => {
  try {
    const info = getUserInfo();
    return String(info?.foundation_user_role || info?.role || 'user');
  } catch (error) {
    console.error('Error getting user role:', error);
    return '';
  }
};

// 注册全局token过期事件监听器
export function onTokenExpired(callback: () => void): () => void {
  window.addEventListener('token_expired', callback as EventListener);
  return () => {
    window.removeEventListener('token_expired', callback as EventListener);
  };
}

// 注册全局认证清除事件监听器
export function onAuthCleared(callback: (reason?: string) => void): () => void {
  const eventHandler = (event: CustomEvent<{reason?: string}>) => {
    callback(event.detail.reason);
  };
  window.addEventListener('auth_cleared', eventHandler as EventListener);
  return () => {
    window.removeEventListener('auth_cleared', eventHandler as EventListener);
  };
}

// 导出存储服务
export { storageService };
