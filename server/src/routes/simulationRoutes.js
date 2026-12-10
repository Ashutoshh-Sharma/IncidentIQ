const express = require('express');
const validate = require('../middleware/validate');
const {
  runSimulationSchema,
  resetSimulationSchema
} = require('../validators/simulationValidator');
const {
  getScenarios,
  postRunSimulation,
  postResetSimulations
} = require('../controllers/simulationController');

const router = express.Router();

router.get('/scenarios', getScenarios);
router.post('/run', validate({ body: runSimulationSchema }), postRunSimulation);
router.post('/reset', validate({ body: resetSimulationSchema }), postResetSimulations);

module.exports = router;
