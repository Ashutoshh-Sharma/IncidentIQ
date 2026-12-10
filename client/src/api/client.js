import axios from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL || '/api';

const http = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json'
  }
});

/**
 * Normalize backend and network errors into a consistent UI-friendly shape.
 */
export class ApiClientError extends Error {
  constructor({ status, code, message, details = [], requestId = null }) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

http.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response) {
      const { status, data } = error.response;
      const errBody = data?.error || {};
      const defaultMessages = {
        400: 'Invalid request parameters or payload.',
        404: 'Requested resource was not found.',
        409: 'Action conflicts with the current incident state.',
        422: 'Evidence requirements were not met for this action.',
        503: 'Backend database is temporarily unavailable.'
      };

      throw new ApiClientError({
        status,
        code: errBody.code || `HTTP_${status}`,
        message: errBody.message || defaultMessages[status] || 'Request failed.',
        details: Array.isArray(errBody.details) ? errBody.details : [],
        requestId: errBody.requestId || null
      });
    }

    throw new ApiClientError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the IncidentIQ backend API. Verify the server is running.',
      details: [],
      requestId: null
    });
  }
);

function cleanParams(params = {}) {
  const cleaned = {};
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== '') {
      cleaned[key] = val;
    }
  }
  return cleaned;
}

export const api = {
  async getHealth() {
    try {
      const res = await http.get('/health');
      return { ok: true, ...res.data };
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 503) {
        return { ok: false, status: 'degraded', db: 'disconnected', message: err.message };
      }
      throw err;
    }
  },

  async listIncidents(params = {}) {
    const res = await http.get('/incidents', { params: cleanParams(params) });
    return res.data;
  },

  async getIncident(id) {
    const res = await http.get(`/incidents/${id}`);
    return res.data;
  },

  async getIncidentTimeline(id, params = {}) {
    const res = await http.get(`/incidents/${id}/timeline`, { params: cleanParams(params) });
    return res.data;
  },

  async updateIncidentStatus(id, payload) {
    const res = await http.patch(`/incidents/${id}/status`, payload);
    return res.data;
  },

  async addIncidentNote(id, payload) {
    const res = await http.post(`/incidents/${id}/notes`, payload);
    return res.data;
  },

  async reanalyzeIncident(id) {
    const res = await http.post(`/incidents/${id}/reanalyze`);
    return res.data;
  },

  async handleRootCauseAction(id, payload) {
    const res = await http.post(`/incidents/${id}/root-cause/confirm`, payload);
    return res.data;
  },

  async listEvents(params = {}) {
    const res = await http.get('/events', { params: cleanParams(params) });
    return res.data;
  },

  async ingestEvent(payload) {
    const res = await http.post('/events', payload);
    return res.data;
  },

  async listScenarios() {
    const res = await http.get('/simulations/scenarios');
    return res.data;
  },

  async runSimulation(payload) {
    const res = await http.post('/simulations/run', payload);
    return res.data;
  },

  async resetSimulations(payload = {}) {
    const res = await http.post('/simulations/reset', payload);
    return res.data;
  }
};
