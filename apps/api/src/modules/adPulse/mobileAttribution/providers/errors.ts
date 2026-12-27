export class AttributionProviderConfigurationError extends Error {
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'AttributionProviderConfigurationError';
  }
}

export class AttributionProviderReconnectRequiredError extends Error {
  statusCode = 409;

  constructor(message = 'Attribution provider requires reconnect') {
    super(message);
    this.name = 'AttributionProviderReconnectRequiredError';
  }
}
