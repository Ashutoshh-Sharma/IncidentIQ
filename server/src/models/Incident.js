const mongoose = require('mongoose');

const { Schema } = mongoose;

const INCIDENT_STATUSES = ['open', 'investigating', 'mitigated', 'resolved'];
const INCIDENT_SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4'];
const ENVIRONMENTS = ['production', 'staging', 'sandbox'];
const ASSESSMENT_STATUSES = ['insufficient_evidence', 'possible', 'probable', 'confirmed'];
const HYPOTHESIS_TIERS = ['insufficient_evidence', 'possible', 'probable'];

const hypothesisSchema = new Schema(
  {
    ruleId: { type: String, required: true, trim: true, maxlength: 64 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    suspectedService: { type: String, required: true, trim: true, lowercase: true, maxlength: 64 },
    confidenceScore: { type: Number, required: true, min: 0, max: 100 },
    confidenceTier: { type: String, required: true, enum: HYPOTHESIS_TIERS },
    summary: { type: String, required: true, trim: true, maxlength: 1000 },
    supportingEventIds: [{ type: Schema.Types.ObjectId, ref: 'Event' }],
    uniqueFingerprints: { type: [String], default: [] },
    independentSignalCount: { type: Number, required: true, min: 0, default: 0 },
    evidenceSignals: { type: [String], default: [] },
    missingSignals: { type: [String], default: [] },
    dismissed: { type: Boolean, default: false }
  },
  { _id: false }
);

const rootCauseAssessmentSchema = new Schema(
  {
    status: {
      type: String,
      enum: ASSESSMENT_STATUSES,
      default: 'insufficient_evidence',
      required: true
    },
    primaryHypothesisId: { type: String, default: null },
    hypotheses: { type: [hypothesisSchema], default: [] },
    confirmedBy: { type: String, default: null, maxlength: 80 },
    confirmedAt: { type: Date, default: null },
    confirmationNote: { type: String, default: null, maxlength: 2000 },
    hasNewCompetingEvidence: { type: Boolean, default: false },
    competingHypothesisRuleId: { type: String, default: null },
    evaluatedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const noteSchema = new Schema(
  {
    author: { type: String, trim: true, maxlength: 80, default: 'oncall-engineer' },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const statusHistorySchema = new Schema(
  {
    fromStatus: { type: String, enum: [...INCIDENT_STATUSES, null], default: null },
    toStatus: { type: String, enum: INCIDENT_STATUSES, required: true },
    changedBy: { type: String, trim: true, maxlength: 80, default: 'system' },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    changedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const incidentSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    status: { type: String, enum: INCIDENT_STATUSES, default: 'open', required: true },
    severity: { type: String, enum: INCIDENT_SEVERITIES, required: true },
    environment: { type: String, enum: ENVIRONMENTS, required: true },
    simulationRunId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128
    },
    primaryService: { type: String, required: true, trim: true, lowercase: true, maxlength: 64 },
    affectedServices: { type: [String], default: [] },
    correlationKeys: { type: [String], default: [] },
    startedAt: { type: Date, required: true },
    lastEventAt: { type: Date, required: true },
    resolvedAt: { type: Date, default: null },
    eventCount: { type: Number, default: 1, min: 0, required: true },
    uniqueEventCount: { type: Number, default: 1, min: 0, required: true },
    rootCauseAssessment: {
      type: rootCauseAssessmentSchema,
      default: () => ({})
    },
    notes: { type: [noteSchema], default: [] },
    statusHistory: { type: [statusHistorySchema], default: [] }
  },
  {
    timestamps: true,
    collection: 'incidents'
  }
);

incidentSchema.index({ status: 1, environment: 1, lastEventAt: -1 });
incidentSchema.index({ environment: 1, correlationKeys: 1, status: 1 });
incidentSchema.index({ affectedServices: 1, status: 1, lastEventAt: -1 });
incidentSchema.index({ environment: 1, simulationRunId: 1, status: 1, lastEventAt: -1 });

const Incident = mongoose.model('Incident', incidentSchema);

module.exports = {
  Incident,
  INCIDENT_STATUSES,
  INCIDENT_SEVERITIES,
  ENVIRONMENTS,
  ASSESSMENT_STATUSES,
  HYPOTHESIS_TIERS
};
