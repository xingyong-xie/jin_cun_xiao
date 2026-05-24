const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { promisify } = require('util');
const { IS_POSTGRES, getDb, saveDb } = require('../db/database');

const execAsync = promisify(exec);
const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const DB_PATH = path.join(__dirname, '..', 'data', 'jin_xiao_cun.db');

// 确保备份目录存在
if (!fs.existsSync(BACKUP_DIR)) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

// 生成备份文件名
function generateBackupFilename() {
  const now = new Date();
  const timeStr = now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') + '_' +
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0');
  const ext = IS_POSTGRES ? 'sql' : 'db';
  return `jin_xiao_cun_backup_${timeStr}.${ext}`;
}

/**
 * 备份 SQLite 数据库
 */
async function backupSQLite() {
  // 先保存当前内存数据到文件
  saveDb();

  const filename = generateBackupFilename();
  const backupPath = path.join(BACKUP_DIR, filename);

  // 复制数据库文件
  fs.copyFileSync(DB_PATH, backupPath);

  // 获取文件大小
  const stats = fs.statSync(backupPath);

  return {
    filename,
    path: backupPath,
    size: stats.size,
    createdAt: new Date().toISOString(),
    type: 'sqlite'
  };
}

/**
 * 备份 PostgreSQL 数据库
 */
async function backupPostgreSQL() {
  const filename = generateBackupFilename();
  const backupPath = path.join(BACKUP_DIR, filename);
  const dbUrl = process.env.DATABASE_URL;

  if (!dbUrl) {
    throw new Error('DATABASE_URL 环境变量未设置');
  }

  try {
    // 使用 pg_dump 导出
    await execAsync(`pg_dump "${dbUrl}" > "${backupPath}"`);

    const stats = fs.statSync(backupPath);

    return {
      filename,
      path: backupPath,
      size: stats.size,
      createdAt: new Date().toISOString(),
      type: 'postgresql'
    };
  } catch (err) {
    if (fs.existsSync(backupPath)) {
      fs.unlinkSync(backupPath);
    }
    throw new Error(`PostgreSQL 备份失败：${err.message}，请确保系统已安装 pg_dump 工具`);
  }
}

/**
 * 执行备份（自动识别数据库类型）
 */
async function createBackup() {
  if (IS_POSTGRES) {
    return await backupPostgreSQL();
  } else {
    return await backupSQLite();
  }
}

/**
 * 获取所有备份文件列表
 */
function getBackupList() {
  const files = fs.readdirSync(BACKUP_DIR);
  const backupFiles = files
    .filter(file => file.startsWith('jin_xiao_cun_backup_'))
    .map(file => {
      const filePath = path.join(BACKUP_DIR, file);
      const stats = fs.statSync(filePath);
      return {
        filename: file,
        size: stats.size,
        createdAt: stats.birthtime.toISOString(),
        type: file.endsWith('.db') ? 'sqlite' : 'postgresql'
      };
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return backupFiles;
}

/**
 * 删除备份文件
 */
function deleteBackup(filename) {
  const filePath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(filePath)) {
    throw new Error('备份文件不存在');
  }
  fs.unlinkSync(filePath);
  return true;
}

/**
 * 恢复 SQLite 数据库
 */
async function restoreSQLite(filename) {
  const backupPath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(backupPath)) {
    throw new Error('备份文件不存在');
  }

  // 恢复前先自动备份当前数据库
  const currentBackup = await createBackup();

  // 替换数据库文件
  fs.copyFileSync(backupPath, DB_PATH);

  return {
    success: true,
    message: 'SQLite 数据库恢复成功，需要重启服务才能生效',
    currentBackup,
    needRestart: true
  };
}

/**
 * 恢复 PostgreSQL 数据库
 */
async function restorePostgreSQL(filename) {
  const backupPath = path.join(BACKUP_DIR, filename);
  if (!fs.existsSync(backupPath)) {
    throw new Error('备份文件不存在');
  }

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL 环境变量未设置');
  }

  // 恢复前先自动备份当前数据库
  const currentBackup = await createBackup();

  try {
    // 使用 psql 恢复
    await execAsync(`psql "${dbUrl}" < "${backupPath}"`);

    return {
      success: true,
      message: 'PostgreSQL 数据库恢复成功',
      currentBackup,
      needRestart: false
    };
  } catch (err) {
    throw new Error(`PostgreSQL 恢复失败：${err.message}，请确保系统已安装 psql 工具`);
  }
}

/**
 * 恢复数据库（自动识别类型）
 */
async function restoreBackup(filename) {
  if (IS_POSTGRES) {
    return await restorePostgreSQL(filename);
  } else {
    return await restoreSQLite(filename);
  }
}

/**
 * 启动定时备份
 * @param {string} cronExpression Cron 表达式，默认每天凌晨 2 点：'0 2 * * *'
 */
function startScheduledBackup(cronExpression = '0 2 * * *') {
  const cron = require('node-cron');

  // 先检查 cron 表达式是否有效
  if (!cron.validate(cronExpression)) {
    console.error(`无效的 Cron 表达式：${cronExpression}，定时备份未启动`);
    return null;
  }

  const task = cron.schedule(cronExpression, async () => {
    try {
      console.log('开始定时备份...');
      const backup = await createBackup();
      console.log(`定时备份完成：${backup.filename}，大小：${(backup.size / 1024 / 1024).toFixed(2)}MB`);

      // 保留最近 30 个备份，删除旧的
      const backups = getBackupList();
      if (backups.length > 30) {
        const toDelete = backups.slice(30);
        toDelete.forEach(b => {
          try {
            deleteBackup(b.filename);
            console.log(`删除旧备份：${b.filename}`);
          } catch (err) {
            console.error(`删除旧备份失败：${b.filename}`, err);
          }
        });
      }
    } catch (err) {
      console.error('定时备份失败：', err);
    }
  });

  console.log(`定时备份已启动，调度规则：${cronExpression}`);
  return task;
}

module.exports = {
  createBackup,
  getBackupList,
  deleteBackup,
  restoreBackup,
  startScheduledBackup
};
