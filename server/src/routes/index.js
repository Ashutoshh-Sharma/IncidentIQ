const express = require('express');
const healthRoutes = require('./healthRoutes');
const eventRoutes = require('./eventRoutes');
const incidentRoutes = require('./incidentRoutes');
const simulationRoutes = require('./simulationRoutes');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/events', eventRoutes);
router.use('/incidents', incidentRoutes);
router.use('/simulations', simulationRoutes);

module.exports = router;
