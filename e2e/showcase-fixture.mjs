import { expect } from '@playwright/test';

const pageName = 'Signal Academy · Growth Blueprint';
const pageSlug = 'showcase-growth-blueprint';
export const smartPageTitle = 'Build a growth system you can repeat';

async function json(responsePromise) {
  const response = await responsePromise;
  if (!response.ok()) {
    throw new Error(`${response.status()} from ${new URL(response.url()).pathname}: ${await response.text()}`);
  }
  return response.json();
}

// Add the one feature fixture the shared reporting seed does not populate.
// Destinations are reserved and the capture never follows them.
export async function publishShowcasePage(request, access, workspaceId) {
  const headers = { Authorization: `Bearer ${access}`, 'X-Ad-Pulse-Workspace-Id': workspaceId };
  const path = '/api/ad-pulse/smart-pages';
  const pages = await json(request.get(path, { headers }));
  const existing = pages.find(({ slug, name }) => slug === pageSlug || name === pageName);
  if (existing?.slug === pageSlug && existing.status === 'published') return pageSlug;

  const page = await json(existing
    ? request.get(`${path}/${existing.id}`, { headers })
    : request.post(path, { headers, data: { templateId: 'creator_course_funnel', name: pageName } }));
  const [variant] = page.variants;
  expect(variant.ctas).toHaveLength(2);
  const [guide, community] = variant.ctas.map(({ id }, index) => ({
    id,
    label: index === 0 ? 'Get the blueprint' : 'Explore the community',
    destinationUrl: index === 0 ? 'https://signal-academy.invalid/blueprint' : 'https://signal-academy.invalid/community',
    type: 'external_url',
    trackingEnabled: true,
    appendUtmParams: true,
    openInNewTab: true,
  }));
  await json(request.put(`${path}/${page.id}`, {
    headers,
    data: {
      revision: page.revision,
      slug: pageSlug,
      status: 'published',
      variants: [{
        id: variant.id,
        name: 'Blueprint offer',
        status: 'active',
        trafficWeight: 100,
        content: [{
          id: variant.content[0].id,
          type: 'hero',
          eyebrow: 'Signal Academy · Growth Blueprint',
          title: smartPageTitle,
          subtitle: 'A practical field guide for small teams running paid campaigns and growing a community.',
          primaryCtaId: guide.id,
          secondaryCtaId: community.id,
        }, {
          id: 'showcase-field-guide',
          type: 'text',
          content: 'Inside the guide: a campaign planning worksheet, a channel-by-channel measurement checklist, and a 30-day experiment calendar.',
        }],
        ctas: [guide, community],
      }],
    },
  }));
  return pageSlug;
}
