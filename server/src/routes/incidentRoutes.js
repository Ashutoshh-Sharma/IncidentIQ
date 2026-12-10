const express = require('express');
const validate = require('../middleware/validate');
const { objectIdParamSchema } = require('../validators/common');
const {
  incidentListQuerySchema,
  incidentTimelineQuerySchema,
  createIncidentNoteSchema,
  updateIncidentStatusSchema,
  rootCauseActionSchema
} = require('../validators/incidentValidator');
const {
  getIncidents,
  getIncident,
  getTimeline,
  postIncidentNote,
  patchIncidentStatus,
  postReanalyzeIncident,
  postRootCauseAction
} = require('../controllers/incidentController');

const router = express.Router();

router.get('/', validate({ query: incidentListQuerySchema }), getIncidents);
router.get('/:id', validate({ params: objectIdParamSchema }), getIncident);
router.get(
  '/:id/timeline',
  validate({ params: objectIdParamSchema, query: incidentTimelineQuerySchema }),
  getTimeline
);
router.post(
  '/:id/notes',
  validate({ params: objectIdParamSchema, body: createIncidentNoteSchema }),
  postIncidentNote
);
router.patch(
  '/:id/status',
  validate({ params: objectIdParamSchema, body: updateIncidentStatusSchema }),
  patchIncidentStatus
);
router.post('/:id/reanalyze', validate({ params: objectIdParamSchema }), postReanalyzeIncident);
router.post(
  '/:id/root-cause/confirm',
  validate({ params: objectIdParamSchema, body: rootCauseActionSchema }),
  postRootCauseAction
);

module.exports = router;
