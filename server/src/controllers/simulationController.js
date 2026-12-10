const {
  listScenarios,
  runScenario,
  resetSimulations
} = require('../services/simulationService');

function getScenarios(req, res) {
  return res.status(200).json({ scenarios: listScenarios() });
}

async function postRunSimulation(req, res, next) {
  try {
    const result = await runScenario(req.body);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
}

async function postResetSimulations(req, res, next) {
  try {
    const result = await resetSimulations(req.body);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getScenarios,
  postRunSimulation,
  postResetSimulations
};
