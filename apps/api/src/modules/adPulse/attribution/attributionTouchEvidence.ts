import type { AdPlatformSlug } from '../types';

export const AD_PLATFORM_ALIASES: Record<string, AdPlatformSlug | undefined> = {
  facebook: 'meta',
  fb: 'meta',
  instagram: 'meta',
  ig: 'meta',
  meta: 'meta',
  google: 'google',
  googleads: 'google',
  google_ads: 'google',
  adwords: 'google',
  tiktok: 'tiktok',
  tik_tok: 'tiktok',
  linkedin: 'linkedin',
  linked_in: 'linkedin',
  reddit: 'reddit',
};

const viewPattern = /impression|view[_-]?through/;

/**
 * Whether the person demonstrably followed a tracked link or ad:
 * - a recorded click event
 * - a landing with a click ID, an ad, ad set or campaign ID, or a campaign tag
 * - a join through an invite link that belongs to an ad. Opening that link is the click.
 * Any other join, an untagged visit and an impression are touches, not clicks.
 */
export function isAdLinkClick(input: {
  type: 'click' | 'visit' | 'join' | 'purchase';
  eventType: string;
  sourceType?: string | null;
  hasClickId: boolean;
  hasAdIdentity: boolean;
  hasCampaignTag: boolean;
}) {
  if (input.type === 'purchase' || viewPattern.test(`${input.eventType} ${input.sourceType || ''}`.toLowerCase())) return false;
  if (input.type === 'click' || input.hasClickId || input.hasAdIdentity) return true;
  return input.type === 'visit' && input.hasCampaignTag;
}
