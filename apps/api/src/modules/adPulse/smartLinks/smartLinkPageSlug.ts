import { Prisma } from '../../../generated/prisma/client';
import prisma from '../../../lib/database';
import { ConflictError } from '../../../middleware/errorHandler';
import { MAX_SMART_LINK_SLUG_LENGTH, normalizeSlug } from './smartLinkPagesUtils';

export const SMART_LINK_SLUG_ATTEMPTS = 50;
const slugConstraint = 'SmartLinkPage_slug_key';

function isSlugCollision(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return false;
  const target = error.meta?.target;
  const adapter = error.meta?.driverAdapterError as {
    cause?: { constraint?: { index?: string } };
  } | undefined;
  return adapter?.cause?.constraint?.index === slugConstraint || target === slugConstraint
    || (error.meta?.modelName === 'SmartLinkPage' && Array.isArray(target) && target.length === 1 && target[0] === 'slug');
}

export async function withAllocatedPageSlug<T>(base: string, write: (slug: string) => Promise<T>, copy = false) {
  const stem = normalizeSlug(base) || 'page';
  for (let attempt = 1; attempt <= SMART_LINK_SLUG_ATTEMPTS; attempt += 1) {
    const suffix = (copy ? '-copy' : '') + (attempt === 1 ? '' : `-${attempt}`);
    const slug = stem.slice(0, MAX_SMART_LINK_SLUG_LENGTH - suffix.length).replace(/-+$/, '') + suffix;
    const existing = await prisma.smartLinkPage.findUnique({ where: { slug }, select: { id: true } });
    if (existing) continue;

    // Retry the whole write in a fresh transaction after a concurrent insert wins the slug.
    try {
      return await write(slug);
    } catch (error) {
      if (!isSlugCollision(error)) throw error;
    }
  }
  throw new ConflictError('Could not allocate a unique page slug. Choose a different page name or slug and try again.', 'SMART_PAGE_SLUG_EXHAUSTED');
}

export async function withPageSlugUpdate<T>(write: () => Promise<T>) {
  try {
    return await write();
  } catch (error) {
    if (!isSlugCollision(error)) throw error;
    throw new ConflictError('That page slug is already in use');
  }
}
