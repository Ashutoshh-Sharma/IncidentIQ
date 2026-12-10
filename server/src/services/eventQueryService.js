const { Event } = require('../models');

async function listEvents(query) {
  const {
    page,
    limit,
    incidentId,
    service,
    environment,
    category,
    severity,
    eventType,
    from,
    to,
    sortBy,
    sortOrder
  } = query;

  const filter = {};
  if (incidentId !== undefined) {
    filter.incidentId = incidentId === 'null' ? null : incidentId;
  }
  if (service) filter.service = service;
  if (environment) filter.environment = environment;
  if (category) filter.category = category;
  if (severity) filter.severity = severity;
  if (eventType) filter.eventType = eventType;

  if (from || to) {
    filter.occurredAt = {};
    if (from) filter.occurredAt.$gte = new Date(from);
    if (to) filter.occurredAt.$lte = new Date(to);
  }

  const direction = sortOrder === 'asc' ? 1 : -1;
  const sortField =
    sortBy === 'lastSeenAt' ? 'lastSeenAt' : sortBy === 'severity' ? 'severity' : 'occurredAt';

  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Event.find(filter)
      .sort({ [sortField]: direction, _id: direction })
      .skip(skip)
      .limit(limit)
      .lean(),
    Event.countDocuments(filter)
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1
    }
  };
}

module.exports = {
  listEvents
};
