# 登錄與鑑權（Pure Frontend：token + employee-info）

本專案目前採用「純前端對接外部 OIDC」的登錄方式：**前端直連外部 `/connect/token` 拿到外部 access token**，再用該 token 直連外部 **employee-info** 取得用戶資料；後端不再對 token 做二次校驗，也不提供 `/auth/me`、`token_login` 等接口。

> 適用場景：內部工具/輕量門戶，由第三方系統（HRSaaS / OIDC Provider）對 token 做最終校驗與授權。

---

## 1. 端點總覽

### 1.1 外部（前端直連）

1) **token（OIDC Provider）**  
`POST {VITE_APP_AUTHORIZATION_API}/connect/token`  
用途：使用 OAuth2 Password Grant 換取外部 `access_token`（本專案稱 `external_token`）。

2) **employee-info（HRSaaS）**  
`GET {VITE_EXTERNAL_API_BASE}{VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT}`  
用途：帶 `external_token` 取得員工信息，用於顯示名稱、以及後續對本專案後端 API 的使用者識別。

### 1.2 後端（本專案）

- 本專案後端 API 使用 `X-Username` 來識別操作者（actor）。  
- **不再提供**：`/api/auth/me`、`/api/auth/external/token_login`、`/api/auth/introspect`。
- 僅保留（可選、可拆卸）：開發環境臨時帳密登錄 `POST /api/auth/dev/password_login`（admin/user/user2）。

---

## 2. 配置項（.env.local / 前端）

在前端根目錄新增/修改 `.env.local`：

```env
# 外部 OIDC Provider 基址（不含 /connect/token）
VITE_APP_AUTHORIZATION_API=https://ome-account.wiltechs.com

# Password Grant 的 client 資訊
VITE_APP_PASSWORD_FLOW_APP_ID=YOUR_CLIENT_ID
VITE_APP_PASSWORD_FLOW_APP_SECRET=YOUR_CLIENT_SECRET
VITE_APP_PASSWORD_FLOW_SCOPES=openid profile offline_access

# 外部員工信息服務
VITE_EXTERNAL_API_BASE=https://hrsaastest-1-api.wiltechs.com
VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT=/api/user/employee-info
```

注意：
- 修改 `.env.local` 後需重啟前端 dev server，變更才會生效。
- 本流程由瀏覽器直連外域 `/connect/token`，若遇到 CORS/網路限制，需由外部系統調整允許來源（或改造為 BFF 模式）。

---

## 3. 登錄流程（前端）

### 3.1 Step A：向 OIDC 換取 external_token

前端使用 `application/x-www-form-urlencoded` 發送：

- `grant_type=password`
- `client_id`（可選，按配置）
- `client_secret`（可選，按配置）
- `username`
- `password`
- `scope`（可選，按配置）

成功後取 `access_token`，寫入本地存儲：

- `localStorage.external_token`

代碼位置：
- [auth.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/auth.ts)

### 3.2 Step B：用 external_token 取得 employee-info

前端拼接 employee-info URL：

- `base = VITE_EXTERNAL_API_BASE`
- `endpoint = VITE_EXTERNAL_EMPLOYEE_INFO_ENDPOINT`（預設 `/api/user/employee-info`）

Header：
- `Authorization: Bearer {external_token}`
- `Accept: application/json`
- 可選：`language`、`Accept-Language`、`tenant-id`、`platform`（可由 localStorage 或 env 覆蓋）

成功後寫入：
- `localStorage.userInfo`（JSON 字串）
- `localStorage.currentUserName`（一般取 nickname 或 name）

代碼位置：
- [auth.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/auth.ts)

### 3.3 Step C：本專案後端 API 的身份傳遞

本專案前端呼叫 `/api/*` 時會自動帶：

- `X-Username: {currentUserName}`（或從 `userInfo` 推導）

後端以 `X-Username` 作為操作者身份，進行表格/權限相關行為與寫入。

代碼位置：
- [api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts)

---

## 4. 登出行為

登出會清除本地與會話的認證相關 key（如 `external_token`、`userInfo`、`currentUserName`），並刷新頁面以清掉記憶體狀態。

代碼位置：
- [App.tsx](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/App.tsx)
- [auth.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/auth.ts)

---

## 5. 開發環境臨時登錄（可拆卸）

僅在開發環境使用，避免外部 OIDC 尚未打通時阻塞開發。

接口：
- `POST /api/auth/dev/password_login`

允許：
- `admin/admin`
- `user/user`
- `user2/user2`

開關：
- `DEV_PASSWORD_LOGIN_ENABLED=false` 可關閉（建議上線前關閉或刪除該路由）

代碼位置：
- [auth.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/auth.js)

