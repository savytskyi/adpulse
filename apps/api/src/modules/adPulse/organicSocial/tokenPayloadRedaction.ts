function tokenMetadata(payload: unknown) {
  if (!payload || typeof payload !== 'object') return undefined;
  const { expires_in: expiresIn, token_type: tokenType } = payload as Record<string, unknown>;
  return {
    ...(typeof expiresIn === 'number' && Number.isFinite(expiresIn) ? { expires_in: expiresIn } : {}),
    ...(typeof tokenType === 'string' && tokenType.toLowerCase() === 'bearer' ? { token_type: 'bearer' } : {}),
  };
}

export function redactOrganicSocialTokenPayload(value: Record<string, unknown>) {
  return {
    ...tokenMetadata(value),
    shortLived: tokenMetadata(value.shortLived),
    longLived: tokenMetadata(value.longLived),
  };
}
