const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const {
  createBackup,
  getBackupList,
  deleteBackup,
  restoreBackup
} = require('../utils/backup');

const router = express.Router();

// 所有备份操作都需要 admin 权限
router.use(authMiddleware, (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '只有管理员可以操作备份恢复' });
  }
  next();
});

// 获取备份列表
router.get('/', async (req, res) => {
  try {
    const backups = getBackupList();
    res.json(backups);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 手动触发备份
router.post('/', async (req, res) => {
  try {
    const backup = await createBackup();
    res.json({
      message: '备份成功',
      backup
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 恢复指定备份
router.post('/:filename/restore', async (req, res) => {
  try {
    const { filename } = req.params;
    const result = await restoreBackup(filename);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 删除指定备份
router.delete('/:filename', async (req, res) => {
  try {
    const { filename } = req.params;
    deleteBackup(filename);
    res.json({ message: '备份删除成功' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
