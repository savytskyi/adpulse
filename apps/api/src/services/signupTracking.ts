import { serverExtension, type SignupTracking } from '../serverExtension';

// How the operator's own customers found the service. The community edition does not record it.

export async function recordSignupTouch(...args: Parameters<SignupTracking['recordTouch']>): Promise<void> {
  await serverExtension().signupTracking?.recordTouch(...args);
}

export function trackSignupSuccess(event: Parameters<SignupTracking['signedUp']>[0]): void {
  serverExtension().signupTracking?.signedUp(event);
}

export function trackLoginSuccess(event: Parameters<SignupTracking['loggedIn']>[0]): void {
  serverExtension().signupTracking?.loggedIn(event);
}

export async function describeSignupAttribution(scope: Parameters<SignupTracking['describe']>[0]): Promise<unknown> {
  return await serverExtension().signupTracking?.describe(scope) ?? null;
}
