const express = require('express');
const { getDatabaseStatus } = require('../config/db');

const router = express.Router();

router.get('/', (req, res) => {
  const dbStatus = getDatabaseStatus();
  const payload = {
    status: dbStatus.isReady ? 'ok' : 'degraded',
    db: dbStatus.state,
    uptimeSec: Math.floor(process.uptime())
  };

  return res.status(dbStatus.isReady ? 200 : 503).json(payload);
});

module.exports = router;
