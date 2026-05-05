const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express'); // 导入express模块
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const DatabaseWrapper = require('./db');
const cookieParser = require('cookie-parser');
const swaggerUi = require('swagger-ui-express');
const swaggerSpecs = require('./config/swagger');
const { getRequestUsername } = require('./utils/request-user');

const app = express();
const port = process.env.PORT || 8002; // 使用8002端口，避免端口冲突
const db = new DatabaseWrapper();

// 中間件
app.use(helmet());
app.use(morgan('combined'));
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  const u = getRequestUsername(req);
  if (u && db && typeof db.upsertSystemUser === 'function') {
    db.upsertSystemUser(u, null, () => next());
  } else {
    next();
  }
});

// Swagger Documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpecs));

// 提供上傳文件的靜態訪問
app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));

// API 路由
app.use('/api/tables', require('./routes/tables'));
app.use('/api/tables', require('./routes/rows'));
app.use('/api/tables', require('./routes/history'));
app.use('/api/tables', require('./routes/permissions'));
app.use('/api/tables', require('./routes/import'));
app.use('/api/tables', require('./routes/api-sync'));
app.use('/api/users', require('./routes/users'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/external', require('./routes/external'));

// 健康檢查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/api/health/db', async (req, res) => {
  try {
    await new Promise((resolve, reject) => {
      db.ping((err, result) => (err ? reject(err) : resolve(result)));
    });
    res.json({ status: 'ok' });
  } catch (e) {
    res.status(500).json({ status: 'error', error: 'DB_UNAVAILABLE' });
  }
});

// 錯誤處理中間件
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// 404 處理
app.use((req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
  console.log(`Health check: http://localhost:${port}/api/health`);
  console.log(`Swagger Docs: http://localhost:${port}/api-docs`);

  // Initialize sync scheduler
  try {
    const syncScheduler = require('./utils/sync-scheduler');
    syncScheduler.start();
    console.log('Sync scheduler started');
  } catch (err) {
    console.error('Failed to start sync scheduler:', err.message);
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  try {
    const syncScheduler = require('./utils/sync-scheduler');
    syncScheduler.stop();
  } catch {}
});

module.exports = app;
