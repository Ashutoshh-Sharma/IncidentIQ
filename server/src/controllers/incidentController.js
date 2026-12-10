const {
  listIncidents,
  getIncidentById,
  getIncidentTimeline,
  addIncidentNote,
  transitionIncidentStatus,
  reanalyzeIncident,
  handleRootCauseAction
} = require('../services/incidentService');

async function getIncidents(req, res, next) {
  try {
    const result = await listIncidents(req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function getIncident(req, res, next) {
  try {
    const incident = await getIncidentById(req.params.id);
    return res.status(200).json({ incident });
  } catch (err) {
    return next(err);
  }
}

async function getTimeline(req, res, next) {
  try {
    const result = await getIncidentTimeline(req.params.id, req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

async function postIncidentNote(req, res, next) {
  try {
    const result = await addIncidentNote(req.params.id, req.body);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
}

async function patchIncidentStatus(req, res, next) {
  try {
    const incident = await transitionIncidentStatus(req.params.id, req.body);
    return res.status(200).json({ incident });
  } catch (err) {
    return next(err);
  }
}

async function postReanalyzeIncident(req, res, next) {
  try {
    const incident = await reanalyzeIncident(req.params.id);
    return res.status(200).json({ rootCauseAssessment: incident.rootCauseAssessment });
  } catch (err) {
    return next(err);
  }
}

async function postRootCauseAction(req, res, next) {
  try {
    const incident = await handleRootCauseAction(req.params.id, req.body);
    return res.status(200).json({ incident });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getIncidents,
  getIncident,
  getTimeline,
  postIncidentNote,
  patchIncidentStatus,
  postReanalyzeIncident,
  postRootCauseAction
};
