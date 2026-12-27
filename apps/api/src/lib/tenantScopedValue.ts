import { createHash } from 'node:crypto';

function buildTenantScope(tenantId: string) {
  return `t_${createHash('sha256').update(tenantId).digest('hex').slice(0, 16)}`;
}

export function scopeTenantValue(tenantId: string | null, value: string, maxLength = 500) {
  if (!tenantId) {
    return value.slice(0, maxLength);
  }

  const prefix = `${buildTenantScope(tenantId)}:`;
  return `${prefix}${value}`.slice(0, maxLength);
}

