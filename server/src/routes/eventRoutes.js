const express = require('express');
const validate = require('../middleware/validate');
const {
  rawEventInputSchema,
  batchEventEnvelopeSchema,
  eventListQuerySchema
} = require('../validators/eventValidator');
const { getEvents, createEvent, createEventBatch } = require('../controllers/eventController');

const router = express.Router();

router.get('/', validate({ query: eventListQuerySchema }), getEvents);
router.post('/', validate({ body: rawEventInputSchema }), createEvent);
router.post('/batch', validate({ body: batchEventEnvelopeSchema }), createEventBatch);

module.exports = router;
