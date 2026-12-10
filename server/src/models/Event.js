const mongoose = require('mongoose');
const { ENVIRONMENTS } = require('./Incident');

const { Schema } = mongoose;

const EVENT_CATEGORIES = [
  'error',
  'deploy',
  'config_change',
  'metric_anomaly',
  'dependency',
  'infra',
  'recovery'
];
const EVENT_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];
const CAUSAL_ROLES = [
  'trigger_candidate',
  'dependency_failure',
  'symptom',
  'recovery_signal',
  'context'
];

const MAX_ATTRIBUTES_BYTES = 16 * 1024;
const MAX_RAW_PAYLOAD_BYTES = 32 * 1024;

function jsonByteLengthWithin(maxBytes) {
  return {
    validator(val) {
      if (val === null || val === undefined) return true;
      return Buffer.byteLength(JSON.stringify(val), 'utf8') <= maxBytes;
    },
    message: `Serialized JSON size must not exceed ${maxBytes} bytes`
  };
}

const eventSchema = new Schema(
  {
    externalEventId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    incidentId: {
      type: Schema.Types.ObjectId,
      ref: 'Incident',
      required: false,
      default: null
    },
    source: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 64
    },
    service: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      minlength: 2,
      maxlength: 64
    },
    environment: {
      type: String,
      enum: ENVIRONMENTS,
      required: true
    },
    category: {
      type: String,
      enum: EVENT_CATEGORIES,
      required: true
    },
    severity: {
      type: String,
      enum: EVENT_SEVERITIES,
      required: true
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80
    },
    message: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 1000
    },
    occurredAt: {
      type: Date,
      required: true
    },
    ingestedAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    traceId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    correlationKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    namespacedTraceId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160
    },
    namespacedCorrelationKey: {
      type: String,
      default: null,
      trim: true,
      maxlength: 160
    },
    deploymentId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    simulationRunId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    fingerprint: {
      type: String,
      required: true,
      trim: true,
      minlength: 8,
      maxlength: 64
    },
    causalRole: {
      type: String,
      enum: CAUSAL_ROLES,
      required: true
    },
    correlationReason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    occurrenceCount: {
      type: Number,
      default: 1,
      min: 1,
      required: true,
      validate: {
        validator: Number.isInteger,
        message: 'occurrenceCount must be an integer'
      }
    },
    lastSeenAt: {
      type: Date,
      required: true
    },
    attributes: {
      type: Schema.Types.Mixed,
      default: {},
      validate: jsonByteLengthWithin(MAX_ATTRIBUTES_BYTES)
    },
    rawPayload: {
      type: Schema.Types.Mixed,
      default: {},
      validate: jsonByteLengthWithin(MAX_RAW_PAYLOAD_BYTES)
    }
  },
  {
    timestamps: false,
    collection: 'events'
  }
);

eventSchema.index({ incidentId: 1, occurredAt: 1 });
eventSchema.index({ incidentId: 1, fingerprint: 1, lastSeenAt: -1 });
eventSchema.index({ environment: 1, incidentId: 1, causalRole: 1, occurredAt: -1 });
eventSchema.index({ service: 1, environment: 1, occurredAt: -1 });
eventSchema.index({ simulationRunId: 1, environment: 1, occurredAt: -1 });
eventSchema.index(
  { source: 1, externalEventId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalEventId: { $type: 'string' } }
  }
);

const Event = mongoose.model('Event', eventSchema);

module.exports = {
  Event,
  EVENT_CATEGORIES,
  EVENT_SEVERITIES,
  CAUSAL_ROLES,
  MAX_ATTRIBUTES_BYTES,
  MAX_RAW_PAYLOAD_BYTES
};
