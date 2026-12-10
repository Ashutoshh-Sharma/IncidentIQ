/**
 * Static directed dependency graph (caller -> downstream dependencies).
 * Used by the correlation engine (Tier 3) and retroactive trigger linking.
 */
const SERVICE_DEPENDENCIES = {
  'api-gateway': ['auth-service', 'checkout-service', 'catalog-service'],
  'checkout-service': ['payment-service', 'inventory-service', 'postgres-primary', 'redis-cache'],
  'payment-service': ['payment-gateway-external', 'postgres-primary'],
  'auth-service': ['redis-cache', 'postgres-primary']
};

/**
 * Return direct upstream callers and direct downstream dependencies for a service.
 */
function getDirectNeighbors(service) {
  const neighbors = new Set();

  const downstream = SERVICE_DEPENDENCIES[service] || [];
  for (const dep of downstream) {
    neighbors.add(dep);
  }

  for (const [caller, deps] of Object.entries(SERVICE_DEPENDENCIES)) {
    if (deps.includes(service)) {
      neighbors.add(caller);
    }
  }

  neighbors.delete(service);
  return Array.from(neighbors);
}

module.exports = {
  SERVICE_DEPENDENCIES,
  getDirectNeighbors
};
