# Docker 打包鏡像與伺服器部署流程

本文件說明本專案如何透過 Dockerfile 與 docker-compose 打包映像、以及如何在伺服器上完成部署與更新。

## 1. 組件與服務拓撲

本專案的 Docker 部署由三個服務組成（同一個 docker-compose network 內互通）：

- mysql（MySQL 8.0）：資料庫
- backend（Node.js API）：容器內埠 4000，不對宿主機公開
- frontend（Nginx 靜態站 + 反向代理）：容器內埠 80，對外公開為宿主機 8081

請求路徑：

- 使用者 → `http://<server>:8081/` → frontend(Nginx)
- frontend(Nginx) 轉發 ` /api/* ` → `http://backend:4000`
- backend 連線資料庫 → `mysql:3306`

對應設定檔：

- 前端映像：[Dockerfile](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/Dockerfile)
- 後端映像：[server/Dockerfile](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/Dockerfile)
- 反向代理與 SPA 路由：[nginx.conf](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/nginx.conf)
- 生產編排：[docker-compose.yml](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/docker-compose.yml)
- 開發用 DB 編排：[docker-compose.dev.yml](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/docker-compose.dev.yml)

## 2. 映像打包（Dockerfile）

### 2.1 前端（root Dockerfile）

前端採用多階段構建：

- builder：`node:20-alpine` 安裝依賴並執行 `npm run build`，產出 `dist/`
- runtime：`nginx:alpine` 提供靜態檔，並使用專案的 `nginx.conf` 做 SPA 與 API 代理

關鍵點：

- 建置產物為 `/app/dist`，複製到 Nginx 的 `/usr/share/nginx/html`
- Nginx 設定覆蓋為 `/etc/nginx/conf.d/default.conf`
- 容器對外埠為 80（compose 端口映射到宿主機 8081）

### 2.2 後端（server/Dockerfile）

後端使用單階段映像：

- base：`node:20-alpine`
- 安裝 `production` 依賴：`npm install --only=production`
- 啟動：`node server.js`
- 容器內埠：4000

## 3. 服務編排（docker-compose）

### 3.1 生產/部署（docker-compose.yml）

服務摘要：

- mysql
  - image：`mysql:8.0`
  - volume：`mysql_data:/var/lib/mysql`（named volume，資料會持久化）
  - healthcheck：`mysqladmin ping`
  - 未對宿主機公開 3306（更安全）
- backend
  - image：`ddrenn/nocodb-backend:${TAG:-latest}`
  - 只 `expose: 4000`（僅供 compose 內部服務互通）
  - 依賴 mysql health 後再啟動
- frontend
  - image：`ddrenn/nocodb-frontend:${TAG:-latest}`
  - ports：`8081:80`（此為對外入口）
  - 依賴 backend

重要：backend 並沒有 `ports: "4000:4000"`，因此宿主機上無法用 `http://<server>:4000` 直接訪問 API。正確對外路徑是透過 frontend 的反代：

- `http://<server>:8081/api/health`

### 3.2 開發用（docker-compose.dev.yml）

此檔只提供本機開發時的 MySQL 與 phpMyAdmin：

- mysql：`3307:3306`（避免佔用本機 3306）
- phpMyAdmin：`8080:80`

## 4. 環境變數與 .env

### 4.1 docker-compose 讀取方式

`docker-compose.yml` 會讀取同目錄下的 `.env`（若存在），並在設定中使用 `${VAR:-default}` 給預設值。

範例檔：

- 生產/部署用變數範本：[.env.example](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/.env.example)
- 後端本機/開發用範本：[server/.env.example](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/server/.env.example)

### 4.2 主要變數

MySQL 容器：

- `MYSQL_ROOT_PASSWORD`
- `MYSQL_DATABASE`
- `MYSQL_USER`
- `MYSQL_PASSWORD`

後端連線（生產 compose 使用 PROD_DB_*）：

- `DB_TYPE=mysql`
- `PROD_DB_HOST`（預設 `mysql`）
- `PROD_DB_PORT`（預設 3306）
- `PROD_DB_USER`
- `PROD_DB_PASSWORD`
- `PROD_DB_NAME`

映像版本：

- `TAG`：控制 frontend/backend 的 image tag，預設 `latest`

## 5. 伺服器部署流程（建議做法）

### 5.1 前置條件

- 伺服器已安裝 Docker 與 Docker Compose（或 Docker Compose v2）
- 防火牆開放對外端口：8081（或你自訂的對外端口）

### 5.2 準備部署目錄

在伺服器建立目錄，放入以下檔案（至少前三個）：

- `docker-compose.yml`
- `nginx.conf`
- `.env`（由 `.env.example` 複製後填入真實密碼/配置）
- （可選）`deploy.sh`：自動 pull + up 的輔助腳本

### 5.3 啟動

在部署目錄內執行：

```bash
docker-compose pull
docker-compose up -d
```

驗證方式：

```bash
curl -f http://localhost:8081/
curl -f http://localhost:8081/api/health
```

### 5.4 更新（拉取新映像）

若你推送了新 tag，兩種更新方式：

方式 A：使用 latest

```bash
docker-compose pull
docker-compose up -d
```

方式 B：指定 TAG

```bash
TAG=202508261230 docker-compose pull
TAG=202508261230 docker-compose up -d
```

## 6. 映像建置與推送（維運側）

專案提供 [build-images.sh](file:///c:/Users/mag.h/Desktop/nocodb-web-portal-uploaddocker-main/nocodb-web-portal-uploaddocker-main/build-images.sh) 於「有原始碼的機器」上建置並推送映像到 Docker Hub：

```bash
./build-images.sh
```

腳本會同時打兩個 tag：

- 時間戳 tag（例如 `YYYYMMDDHHMM`）
- `latest`

伺服器端再透過 `docker-compose pull` 拉取對應 tag 的映像更新。

## 7. 目前腳本/設定的注意事項（部署時最常踩到）

1) `deploy.sh` 的健康檢查路徑與 compose 設定不一致  
`deploy.sh` 會檢查 `http://localhost:4000/api/health`，但 `docker-compose.yml` 並未將 backend 4000 對外發布，因此在宿主機上通常會失敗。建議以 `http://localhost:8081/api/health` 作為對外檢查點，或改成在容器內執行檢查。

2) 外部 MySQL 的使用方式  
`docker-compose.yml` 目前固定會啟動內建 mysql，backend 也 `depends_on` 該 mysql。若要「完全改用外部 MySQL 且不啟動內建 mysql」，需要調整 compose（移除 mysql service 與 backend 的 depends_on），並在 `.env` 內填寫 `PROD_DB_*` 指向外部資料庫。

3) 資料備份目標  
生產 compose 使用 named volume `mysql_data` 持久化 MySQL 資料，備份應以該 volume 為主，而非備份專案目錄下的資料夾。

