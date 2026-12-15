function discoverEnvironment(nodeEnvironment = process.env.NODE_ENV) {
  const environment = nodeEnvironment?.trim();

  if (!environment) {
    throw new Error('[Environment] NODE_ENV is required to select application properties.');
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(environment)) {
    throw new Error(
      '[Environment] NODE_ENV may contain only letters, numbers, hyphens, and underscores.'
    );
  }

  const knownEnvironments = {
    dev: { propertiesSuffix: 'dev', nodeEnvironment: 'development' },
    prod: { propertiesSuffix: 'prod', nodeEnvironment: 'production' },
    development: { propertiesSuffix: 'dev', nodeEnvironment: 'development' },
    production: { propertiesSuffix: 'prod', nodeEnvironment: 'production' },
  };

  const discoveredEnvironment = knownEnvironments[environment];
  if (discoveredEnvironment) {
    process.env.NODE_ENV = discoveredEnvironment.nodeEnvironment;
    return discoveredEnvironment.propertiesSuffix;
  }

  return environment;
}

module.exports = {
  discoverEnvironment,
};
