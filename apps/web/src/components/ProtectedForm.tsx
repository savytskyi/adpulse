import type { ReactNode } from 'react';
import { webExtension } from '../webExtension';

/** Names a form that asks for a secret or deletes data for good. An edition can put something else in its place. */
export type ProtectedFormId =
  | 'stripe' | 'wayforpay' | 'paddle' | 'shopify' | 'google_play' | 'apple_iap' | 'appsflyer'
  | 'whatsapp_business_messaging' | 'instagram_messaging' | 'facebook_messenger'
  | 'tracking_provider' | 'delete_workspace' | 'delete_account';

/** Shows the form itself, unless the edition replaces it. */
export function ProtectedForm({ children, form }: { children: ReactNode; form: ProtectedFormId }) {
  const Replacement = webExtension().ProtectedForm;
  return Replacement ? <Replacement form={form} /> : <>{children}</>;
}
