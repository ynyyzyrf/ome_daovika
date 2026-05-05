const cron = require('node-cron');
const DatabaseWrapper = require('../db');
const { runSync } = require('./sync-engine');

const db = new DatabaseWrapper();

const runAsync = (fn, ...args) => new Promise((resolve, reject) => {
  fn(...args, (err, res) => {
    if (err) reject(err);
    else resolve(res);
  });
});

const jobs = new Map(); // configId -> cronJob
const runningSyncs = new Set(); // configId -> bool

async function loadAndScheduleAll() {
  // Clear existing jobs
  for (const [id, job] of jobs) {
    job.stop();
  }
  jobs.clear();

  try {
    // Load all enabled scheduled configs
    const allConfigs = await runAsync(db.getApiSyncConfigs.bind(db), null);
    const scheduledConfigs = allConfigs.filter(
      c => c.enabled === 1 || c.enabled === true && c.sync_mode === 'scheduled' && c.cron_expression
    );

    for (const config of scheduledConfigs) {
      scheduleConfig(config);
    }

    console.log(`[SyncScheduler] Scheduled ${jobs.size} sync jobs`);
  } catch (err) {
    console.error('[SyncScheduler] Failed to load configs:', err.message);
  }
}

function scheduleConfig(config) {
  if (!config.cron_expression) return;
  if (!cron.validate(config.cron_expression)) {
    console.warn(`[SyncScheduler] Invalid cron expression for config "${config.name}" (${config.id}): ${config.cron_expression}`);
    return;
  }

  const job = cron.schedule(config.cron_expression, async () => {
    if (runningSyncs.has(config.id)) {
      console.log(`[SyncScheduler] Sync "${config.name}" already running, skipping`);
      return;
    }

    runningSyncs.add(config.id);
    try {
      console.log(`[SyncScheduler] Starting scheduled sync "${config.name}" (${config.id})`);
      await runSync(config.id);
      console.log(`[SyncScheduler] Completed scheduled sync "${config.name}"`);
    } catch (err) {
      console.error(`[SyncScheduler] Failed sync "${config.name}":`, err.message);
    } finally {
      runningSyncs.delete(config.id);
    }
  });

  jobs.set(config.id, job);
  console.log(`[SyncScheduler] Scheduled "${config.name}" (${config.cron_expression})`);
}

/**
 * Reload all scheduled jobs from DB. Call this after config CRUD.
 */
async function reload() {
  await loadAndScheduleAll();
}

/**
 * Start the scheduler. Called at server startup.
 */
function start() {
  loadAndScheduleAll().catch(err => {
    console.error('[SyncScheduler] Start failed:', err.message);
  });
}

/**
 * Stop all scheduled jobs. Called at graceful shutdown.
 */
function stop() {
  for (const [id, job] of jobs) {
    job.stop();
  }
  jobs.clear();
  console.log('[SyncScheduler] All jobs stopped');
}

module.exports = { start, stop, reload };
