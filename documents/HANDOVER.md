# 项目交接文档（NoCoDB Web Portal）

本文档面向接手同学，目标是用“能跑起来 + 能定位代码 + 能改功能”的粒度，快速理解本项目结构、技术栈、核心模块与数据流。

## 1. 项目概览

NoCoDB Web Portal 是一个轻量级“自定义数据表 + 视图”的 Web 应用：

- 前端：单页应用（SPA），提供表管理、行编辑、网格/卡片视图、导出、拖拽排序、文件上传、历史快照等能力。
- 后端：Express API，负责表/行 CRUD、行顺序持久化、文件落盘与访问、历史快照与回滚、用户设置存取、OIDC 登录相关接口。
- 数据库：MySQL（当前实现强制使用 MySQL 驱动）。
- 部署：前端打包后由 Nginx 提供静态资源，并将 `/api/` 反代到后端服务。

## 2. 目录结构（核心）

```
├─ src/                        # 前端源码（React + TS）
│  ├─ components/              # 业务组件
│  │  ├─ ui/                   # Radix/Tailwind 基础组件封装
│  │  ├─ DataTable.tsx         # 网格视图：编辑/筛选/排序/导出/拖拽
│  │  ├─ CardView.tsx          # 卡片视图
│  │  ├─ TableManager.tsx      # 表/列配置管理
│  │  ├─ UserProfilePage.tsx   # 用户信息页
│  │  └─ UserInfoCard.tsx      # 用户信息卡片
│  ├─ hooks/
│  │  ├─ use-tables.ts         # 表/行数据加载与 CRUD（核心数据流）
│  │  └─ use-tables-new.ts     # 备选实现（需评估是否在用）
│  ├─ lib/
│  │  ├─ api.ts                # API 封装（/api 调用 + Bearer token）
│  │  ├─ auth.ts               # 前端鉴权与用户信息（本地存储 + 外部 API）
│  │  ├─ supabase.ts           # 旧的 Supabase 适配（当前后端已改为 MySQL）
│  │  └─ utils.ts
│  ├─ styles/theme.css         # 主题变量
│  ├─ App.tsx                  # 应用主入口（页面组合与业务交互集中）
│  └─ main.tsx                 # React 挂载入口
│
├─ server/                     # 后端源码（Express + MySQL）
│  ├─ server.js                # 后端入口：中间件 + 路由挂载 + Swagger
│  ├─ config/
│  │  ├─ db.config.js          # MySQL 连接配置（dev/test/prod）
│  │  └─ swagger.js            # Swagger 配置
│  ├─ db/
│  │  ├─ index.js              # DB 工厂（当前固定 MySQL）
│  │  └─ mysql-database.js     # MySQL 适配层（建表 + CRUD + 历史 + 用户设置）
│  ├─ routes/
│  │  ├─ tables.js             # 表结构 CRUD + 引用检查/确认删除
│  │  ├─ rows.js               # 行 CRUD + 批量操作 + 行顺序 + 文件上传
│  │  ├─ history.js            # 历史快照：列表/详情/新增/清空/回滚
│  │  ├─ users.js              # 用户设置：role/permissions 的读写
│  │  └─ auth.js               # OIDC：login/callback/me/introspect
│  └─ uploads/                 # 上传落盘目录（运行时生成，API 静态暴露）
│
├─ docker-compose.yml           # 生产编排：mysql + backend + frontend
├─ docker-compose.dev.yml       # 开发编排：mysql + phpMyAdmin
├─ nginx.conf                   # 前端 Nginx：SPA 路由 + /api 反代
├─ Dockerfile                   # 前端镜像多阶段构建（Vite build -> Nginx）
└─ .env / .env.example          # Docker/生产环境变量示例
```

## 3. 技术栈与关键依赖

### 3.1 前端

- React 19 + TypeScript
- Vite 6（开发端口 5000，代理 `/api -> http://localhost:8000`）
  - 配置：[vite.config.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/vite.config.ts#L11-L33)
- TailwindCSS v4 + Radix UI（组件集中在 [src/components/ui](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/components/ui)）
- 交互/体验：dnd-kit（拖拽）、xlsx（导出）、sonner（toast）、lucide-react（图标）
- API 封装：[src/lib/api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts)

### 3.2 后端

- Node.js + Express
- MySQL（mysql2/promise）
- multer（文件上传落盘）
- Swagger UI（`/api-docs`）
- OIDC（openid-client）：登录跳转、回调换码、token introspection
  - 路由：[server/routes/auth.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/auth.js)

## 4. 运行方式（开发 / Docker）

### 4.1 本地开发（推荐：前后端分离）

1) 启动 MySQL（可用 compose dev）

- 使用 [docker-compose.dev.yml](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/docker-compose.dev.yml)
  - MySQL：3306
  - phpMyAdmin：8080

2) 启动后端（默认 8000）

- 入口：[server/server.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/server.js#L12-L41)
- 环境变量示例：[server/.env.example](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/.env.example)

3) 启动前端（默认 5000）

- Vite 代理配置：[vite.config.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/vite.config.ts#L25-L33)
- 前端会请求 `/api/...`，由 Vite 代理到后端 `http://localhost:8000`

### 4.2 Docker 部署（生产形态）

- 编排文件：[docker-compose.yml](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/docker-compose.yml)
  - mysql 容器：内部网络名 `mysql`
  - backend 容器：内部端口 `4000`（不对外暴露）
  - frontend 容器：对外 `8081:80`
- Nginx：
  - SPA 路由：`try_files ... /index.html`
  - `/api/` 反代到 `http://backend:4000`
  - 配置：[nginx.conf](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/nginx.conf#L7-L23)

## 5. 环境变量与配置点

### 5.1 后端数据库配置

- 配置文件：[server/config/db.config.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/config/db.config.js)
- development 读取：`DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME/...`
- production 读取：`PROD_DB_HOST/PROD_DB_PORT/PROD_DB_USER/PROD_DB_PASSWORD/PROD_DB_NAME`

### 5.2 前端 API 地址

- 默认：`/api`（配合 Vite proxy 或 Nginx 反代）
- 可配置：`VITE_API_BASE_URL`
  - 处理逻辑见 [getApiOrigin](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts#L339-L341)

### 5.3 OIDC 配置（后端）

在后端环境变量中配置（未在示例文件里列出，需要补充到部署环境）：

- `OIDC_ISSUER_URL`（必填）
- `OIDC_CLIENT_ID`（必填）
- `OIDC_CLIENT_SECRET`（可选，取决于提供方）
- `OIDC_REDIRECT_URI`（默认 `http://localhost:8001/api/auth/callback`）
- `OIDC_SCOPES`（默认 `openid profile email`）
- `OIDC_INTROSPECT_URL`（默认从 issuer 推导）

实现见：[server/routes/auth.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/auth.js#L10-L17)

## 6. 数据模型（MySQL）

MySQL 初始化在后端启动时自动执行（创建表结构）：

- 表元数据：`tables`（`columns` 为 JSON）
- 行数据：`rows`（`data` 为 JSON；内部以“整行 JSON”方式存储）
- 行顺序：`row_orders`（`(table_id, row_id)` 主键，position）
- 历史快照：`table_history`（`snapshot` 为 JSON）
- 用户设置：`user_settings`（`permissions` 为 JSON）

对应实现：[server/db/mysql-database.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/db/mysql-database.js#L21-L88)

## 7. 核心功能模块与调用链路

### 7.1 表/列（元数据）

- 前端入口：表管理与列配置主要集中在
  - [TableManager.tsx](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/components/TableManager.tsx)
  - [useTables](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/hooks/use-tables.ts#L45-L117)
- 后端路由：[server/routes/tables.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/tables.js)
  - `GET /api/tables`：返回所有表（columns 反序列化为数组）
  - `POST /api/tables`：创建表（id 为 uuid）
  - `PUT /api/tables/:tableId`：更新表结构，支持“删除列影响引用时需要确认”的协议
  - `DELETE /api/tables/:tableId`：删除表，同样有引用确认逻辑

### 7.2 行数据 CRUD / 批量更新

- 前端：网格视图 [DataTable.tsx](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/components/DataTable.tsx) + [useTables](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/hooks/use-tables.ts)
- 后端路由：[server/routes/rows.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/rows.js)
  - `GET /api/tables/:tableId/rows`：返回行列表（后端根据 `row_orders` 排序，前端会把 `data` 展开到顶层字段）
  - `POST /api/tables/:tableId/rows`：创建行（uuid）
  - `PUT /api/tables/:tableId/rows/:rowId`：更新行（MySQL 适配层以“合并更新”方式避免覆盖）
  - `POST /api/tables/:tableId/rows/batch`：批量 create/update/delete（当前实现以并发 Promise.all 为主，非强事务）

### 7.3 行拖拽排序（持久化）

- 前端：`useTables` 加载时默认使用后端返回顺序；更新表时会调用 `setRowOrder`
  - [use-tables.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/hooks/use-tables.ts#L63-L79)
- 后端：
  - `GET /api/tables/:tableId/rows/order`
  - `PUT /api/tables/:tableId/rows/order`
  - 实现见 [rows.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/rows.js#L139-L191) 与 [mysql-database.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/db/mysql-database.js#L306-L340)

### 7.4 文件上传

- 前端：`apiService.uploadFile` 使用 `FormData` 调用
  - [api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts#L153-L184)
- 后端：multer 落盘到 `server/uploads/<tableId>/<rowId>/` 并把文件信息写入行 JSON 的 `columnId` 字段
  - [rows.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/rows.js#L47-L358)
- 静态访问：`/api/uploads/...`（后端静态目录映射）
  - [server.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/server.js#L28-L30)

### 7.5 历史快照（保存 / 回滚）

- 前端 API 封装：`getHistoryList/getHistoryEntry/createHistorySnapshot/revertToHistory/clearHistory`
  - [api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts#L205-L238)
- 后端路由：[history.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/history.js)
  - 后端支持“前端不传 snapshot 时自动生成当前快照”

### 7.6 用户设置（role/permissions）

- 前端：通过 `apiService.getUserSettings/updateUserSettings` 调用
  - [api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts#L192-L203)
- 后端：[users.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/users.js)
- 数据表：`user_settings`（permissions 存 JSON 字符串/JSON）

### 7.7 登录与鉴权（现状）

项目存在“两套用户/鉴权来源”的迹象，需要接手后统一：

1) 后端 OIDC：`/api/auth/login -> /api/auth/callback -> /api/auth/me`
   - [auth.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/auth.js)
2) 前端本地 token + 外部用户信息接口（HRSaaS）
   - [src/lib/auth.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/auth.ts#L29-L36)
   - `apiService` 对写操作会要求 `currentUserName` 或 `userInfo` 存在，否则抛 `NOT_AUTHENTICATED`
     - [api.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/lib/api.ts#L20-L36)

## 8. 关键约定（数据结构）

- 表结构 `columns`：作为 JSON 数组存 DB，定义在
  - [types.ts:Column](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/types.ts#L1-L25)
- 行数据：本质是“任意 key-value 的 JSON”，并在后端以 JSON 列整行存储（包含 `id/table_id` 等字段）
- 文件列：在行 JSON 的对应 `columnId` 上保存 `{name,size,type,url,path}`

## 9. 已发现的不一致 / 风险点（接手必看）

以下内容不会阻止你跑起来，但会影响后续维护与扩展，建议作为第一轮治理目标：

1) 文档与真实实现不一致（SQLite/Supabase vs MySQL）
   - README/SETUP/PRODUCTION 文档仍大量描述 SQLite/Supabase，但后端实际为 MySQL，且 DB 工厂硬编码为 mysql
   - DB 工厂：[server/db/index.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/db/index.js#L1-L5)

2) 关系字段字段名不统一
   - 前端类型定义：`relation.type: 'single'|'multiple'`
   - 后端关系处理使用：`relation.multiSelect`
   - 典型位置：[tables.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/tables.js#L250-L289) 与 [types.ts](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/src/types.ts#L18-L25)

3) dictRef 删除引用的判断逻辑可能有 bug
   - 引用检查按 `column.dictRef.tableId` 判断
   - 删除表时清理却按 `column.dictRef === tableId` 判断（对象 vs 字符串）
   - 位置：[tables.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/tables.js#L547-L565)

4) history 列表接口参数未完全落地
   - 路由支持 `cursor/actor/source/from/to`，但 MySQL 适配层 `getHistoryList` 当前仅 `LIMIT`，未实现过滤与游标
   - 路由：[history.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/routes/history.js#L8-L28)
   - DB：[mysql-database.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/db/mysql-database.js#L378-L403)

5) 部分脚本/文档可能过期
   - `server/package.json` 中存在 `init-db` 脚本，但仓库里未看到 `scripts/init-db.js`（需确认是否遗漏）
   - [server/package.json](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/package.json#L6-L10)

6) Docker 下 uploads 持久化缺失
   - 当前 compose 未挂载 uploads 目录卷，容器重建可能丢失上传文件（建议补 volume）
   - 上传目录静态暴露见 [server.js](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/server.js#L28-L30)

## 10. 建议的接手路线（最小成本）

1) 先跑通本地：MySQL（dev compose）+ 后端 8000 + 前端 5000（确认 CRUD/上传/历史）
2) 再跑通 Docker：`docker-compose.yml`（确认 8081 UI + /api 反代）
3) 做一次“鉴权与用户体系”梳理：明确以 OIDC `/api/auth/me` 还是 HRSaaS 为准
4) 修正文档：把 SQLite/Supabase 相关说明移动到“历史实现/可选项”，并补齐 OIDC 环境变量说明

