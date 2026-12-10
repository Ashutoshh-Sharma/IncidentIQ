const { ingestSingleEvent, ingestEventBatch } = require('../services/eventIngestionService');
const { listEvents } = require('../services/eventQueryService');

async function getEvents(req, res, next) {
  try {
    const result = await listEvents(req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function createEvent(req, res, next) {
  try {
    const rawInput = req.originalBody || req.body;
    const result = await ingestSingleEvent(req.body, rawInput);

    return res.status(result.httpStatus).json({
      event: result.event,
      incident: result.incident,
      correlationDecision: result.correlationDecision
    });
  } catch (err) {
    return next(err);
  }
}

async function createEventBatch(req, res, next) {
  try {
    const result = await ingestEventBatch(req.body.events);
    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getEvents,
  createEvent,
  createEventBatch
};
