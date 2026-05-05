# OIDC 相關接口關鍵代碼說明（token / token_login / me / employee-info）

本文檔專門針對你在瀏覽器 Network 面板裏看到的四個接口，整理了關鍵代碼和行爲說明，方便新人按圖索驥排查問題。

- `token`：外部 OIDC `/connect/token`
- `token_login`：後端 `/api/auth/external/token_login`
- `me`：後端 `/api/auth/me`
- `employee-info`：外部員工信息接口

---

## 1. token：前端直連 OIDC `/connect/token`

**請求示例（瀏覽器裏看到）**

- Request URL：`https://ome-account.omenow.com/connect/token`
- Method：`POST`
- Content-Type：`application/x-www-form-urlencoded`

**對應前端代碼**

文件：[auth.ts](file:///c:/Users/mag.h/Desktop/mxk%20OK/frontend/src/store/auth.ts)

```ts
// 前端直連外部認證（密碼模式）換取 access_token
const base = String(import.meta.env.VITE_APP_AUTHORIZATION_API || '').replace(/\/$/, '')
const clientId = String(import.meta.env.VITE_APP_PASSWORD_FLOW_APP_ID || '')
const clientSecret = String(import.meta.env.VITE_APP_PASSWORD_FLOW_APP_SECRET || '')
const scopes = String(import.meta.env.VITE_APP_PASSWORD_FLOW_SCOPES || '')

const urlParams = new URLSearchParams()
urlParams.append('grant_type', 'password')
if (clientId) urlParams.append('client_id', clientId)
if (clientSecret) urlParams.append('client_secret', clientSecret)
urlParams.append('username', u)
urlParams.append('password', password)
if (scopes) urlParams.append('scope', scopes)

const response = await axios.post(`${base}/connect/token`, urlParams, {
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
})

const { access_token, refresh_token, expires_in, token_type } = response.data || {}
```

**關鍵點說明**

- 地址由 `VITE_APP_AUTHORIZATION_API` + `/connect/token` 組成。
- 採用 OAuth2 密碼模式，表單字段包括 `grant_type=password`、`username`、`password`，以及可選的 `client_id`、`client_secret`、`scope`。
- 返回的 `access_token` 後面會用於：
  - 本地 `/auth/external/token_login`（後端兌換內部 JWT）
  - 外部 `employee-info` 接口（查詢員工信息）

---

## 2. token_login：後端兌換本地 JWT

URL：`POST /api/auth/external/token_login`  
請求體：

```json
{
  "external_access_token": "<前一步拿到的外部 access_token>"
}
```

### 2.1 前端調用位置

文件：[auth.ts](file:///c:/Users/mag.h/Desktop/mxk%20OK/frontend/src/store/auth.ts)

```ts
// 使用外部 access_token 向後端兌換本地 JWT
const res = await api.post('/auth/external/token_login', {
  external_access_token: access_token,
})
this.token = res.data.access_token
localStorage.setItem('token', this.token)
await this.fetchMe()
try { await this.fetchExternalEmployeeInfo() } catch {}
```

### 2.2 後端處理邏輯

文件：[auth.py](file:///c:/Users/mag.h/Desktop/mxk%20OK/backend/app/api/routes/auth.py#L130-L230)

```py
@router.post("/external/token_login", response_model=Token)
async def external_token_login(payload: ExternalTokenLoginRequest, db: Session = Depends(get_db)):
    if not settings.EXTERNAL_AUTH_ENABLED:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={
            "code": "external_auth_disabled",
            "message": "外部认证未启用"
        })

    # 1) 使用後端配置的 clientId/clientSecret 對外部 access_token 做內省
    try:
        claims = await external_auth.introspect_token(payload.external_access_token)
    except external_auth.ExternalAuthError as e:
        msg = str(e)
        code = "external_introspection_not_configured" if "not configured" in msg else "external_introspection_error"
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={
            "code": code,
            "message": "外部令牌校验失败",
            "error": msg[:200]
        })

    # 2) active 檢查：如果外部聲明 active=false，直接拒絕
    active = claims.get("active")
    if active is False:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={
            "code": "external_token_inactive",
            "message": "外部令牌未激活"
        })

    # 3) Issuer / Audience 校驗（按 .env 配置可選開啟）
    iss = claims.get("iss")
    if settings.EXTERNAL_AUTH_ISSUER and iss:
        iss_norm = iss.rstrip('/') if isinstance(iss, str) else iss
        cfg_norm = settings.EXTERNAL_AUTH_ISSUER.rstrip('/')
        if iss_norm != cfg_norm:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={
                "code": "issuer_mismatch",
                "message": "外部令牌发行方不匹配"
            })

    aud = claims.get("aud")
    audiences = settings.EXTERNAL_AUTH_AUDIENCE
    if audiences and aud:
        if isinstance(aud, str):
            ok = aud in audiences
        elif isinstance(aud, (list, tuple)):
            ok = any(a in audiences for a in aud)
        else:
            ok = False
        if not ok:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={
                "code": "audience_mismatch",
                "message": "外部令牌受众不匹配"
            })

    # 4) 根據 claims 中的 username/preferred_username/sub 映射本地用戶
    ext_username = claims.get("username") or claims.get("preferred_username") or claims.get("sub")
    if not ext_username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={
            "code": "username_claim_missing",
            "message": "外部令牌缺少用户名声明"
        })

    user = db.query(User).filter(User.username == ext_username).first()
    if not user:
        ext_email = claims.get("email") or f"{ext_username}@example.com"
        user = User(
            username=ext_username,
            email=ext_email,
            hashed_password=get_password_hash("external_auth"),
            role=UserRole.user,
            is_active=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
    elif not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail={
            "code": "user_disabled",
            "message": "用户已禁用"
        })

    # 5) 可選：再次利用外部 token 同步 ecosystem / superior
    try:
        info = await external_auth.get_employee_info(payload.external_access_token)
        dept = external_auth.extract_department_name(info)
        if dept and dept != user.ecosystem:
            user.ecosystem = dept
            db.commit()
            db.refresh(user)
        sup = external_auth.extract_superior_nickname(info)
        if sup and sup != user.superior:
            user.superior = sup
            db.commit()
            db.refresh(user)
    except Exception:
        pass

    # 6) 最終兌換本地 JWT，發給前端
    access_token = create_access_token(subject=user.username)
    return Token(access_token=access_token)
```

**關鍵點說明**

- 內省端點地址來自 `.env` 的 `EXTERNAL_AUTH_INTROSPECTION_URL` 或 `EXTERNAL_AUTH_ISSUER + /connect/introspect`。
- 僅在內省通過、發行方 / 受眾匹配、用戶處於啟用狀態時，才會簽發本地 JWT。
- 員工信息同步是可選的，即便失敗也不影響登錄成功。

---

## 3. me：獲取當前登錄用戶 `/auth/me`

URL：`GET /api/auth/me`  
用途：前端在拿到本地 JWT 後，調這個接口獲取當前用戶信息，填充頭像區、權限等。

### 3.1 前端調用

文件：[auth.ts](file:///c:/Users/mag.h/Desktop/mxk%20OK/frontend/src/store/auth.ts#L75-L77)

```ts
async fetchMe() {
  const res = await api.get('/auth/me')
  this.user = res.data
}
```

### 3.2 後端實現

文件：[auth.py](file:///c:/Users/mag.h/Desktop/mxk%20OK/backend/app/api/routes/auth.py#L232-L234)

```py
@router.get("/me", response_model=UserRead)
def me(current_user: User = Depends(get_current_user)):
    return current_user
```

其中 `get_current_user` 會根據請求頭 `Authorization: Bearer <token>` 做兩層判斷：

1. 先當作本地 JWT 解碼，從 `sub` 取出 username，查 `users` 表。
2. 如果 JWT 解碼失敗，且配置了外部內省，則把這個 token 當作外部 token 走一次 `introspect_token`。

詳見：[deps.py](file:///c:/Users/mag.h/Desktop/mxk%20OK/backend/app/api/deps.py#L18-L51)。

---

## 4. employee-info：員工信息接口

這條請求通常會顯示為 `employee-info`，具體 URL 由前端根據配置組裝：

- 基礎地址：`VITE_EXTERNAL_API_BASE`（例如 `https://api.tlentlink.com`）
- 路徑：`VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT`（默認 `/api/user/employee-info`）

### 4.1 前端調用入口

文件：[auth.ts](file:///c:/Users/mag.h/Desktop/mxk%20OK/frontend/src/store/auth.ts#L79-L83)

```ts
async fetchExternalEmployeeInfo() {
  try {
    const { getExternalEmployeeInfo } = await import('../services/external')
    const data = await getExternalEmployeeInfo()
    this.externalEmployee = data
  } catch (e: any) {
    console.error('fetchExternalEmployeeInfo error', e?.response?.data || e)
  }
}
```

### 4.2 真正發請求的實現

文件：[external.ts](file:///c:/Users/mag.h/Desktop/mxk%20OK/frontend/src/services/external.ts#L18-L42)

```ts
export async function getExternalEmployeeInfo(): Promise<ExternalEmployeeInfo | any> {
  const base = String(import.meta.env.VITE_EXTERNAL_API_BASE || '').replace(/\/$/, '')
  const endpoint = String(import.meta.env.VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT || '/api/user/employee-info')
  const url = endpoint.startsWith('http') ? endpoint : `${base}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`

  // 使用登錄階段落到 localStorage 的 external_token 作為員工信息接口的 Bearer Token
  const token = localStorage.getItem('external_token') || ''
  if (!url || !token) {
    throw new Error('外部接口未配置或缺少 external_token')
  }

  const headers: Record<string, string> = { Accept: 'application/json' }
  const lang = String(localStorage.getItem('VITE_APP_LANGUAGE') || import.meta.env.VITE_APP_LANGUAGE || '')
  const tenantId = String(localStorage.getItem('VITE_APP_TENANT_ID') || import.meta.env.VITE_APP_TENANT_ID || '')
  const platform = String(localStorage.getItem('VITE_APP_PLATFORM') || import.meta.env.VITE_APP_PLATFORM || '')

  if (lang) {
    headers['language'] = lang
    headers['Accept-Language'] = lang
  }
  if (tenantId) headers['tenant-id'] = tenantId
  if (platform) headers['platform'] = platform
  headers['Authorization'] = `Bearer ${token}`

  const resp = await axios.get(url, { headers })
  return resp.data
}
```

**關鍵點說明**

- `external_token` 來自第一步 `/connect/token` 的響應，由前端在登錄時寫入 `localStorage`。
- 語言、租戶、平臺這幾個 header 可以通過 `.env` 或本地存儲覆蓋，方便對接不同環境。
- 若請求報錯，拋出的錯誤信息裏會包含 HTTP 狀態碼，便於在瀏覽器 Console 中快速定位。

---

## 5. 串起來看整個請求鏈路

當你在登錄頁使用“外部登錄（前端模式）”時，Network 面板裏通常會依次看到：

1. **token**  
   - 發送方：前端  
   - 目的：向 OIDC IdP 換取外部 `access_token` / `id_token` 等。

2. **token_login**  
   - 發送方：前端  
   - 目的：把外部 `access_token` 交給後端，經過內省與用戶映射後，兌換為本地 JWT。

3. **me**  
   - 發送方：前端  
   - 目的：帶上本地 JWT 調 `/auth/me`，獲取當前用戶信息，決定菜單、權限等。

4. **employee-info**  
   - 發送方：前端  
   - 目的：帶上 `external_token` 直連公司員工信息接口，同步部門、上級等額外信息。

新人只要對照這份文檔和 Network 面板，就可以快速理解每一條請求是誰發起、攜帶哪個 Token、在前後端分別走到哪段代碼。

