/**
 * Refreshes the saved previews of the Roles links, run by `saveRoles`.
 *
 * The form reads a page once, when its address is typed, and that preview used to stay forever: a
 * site that got its picture later never showed one, an address picture that moved stayed broken,
 * and "Save" pressed before the page had answered saved no preview at all. Saving Roles now reads
 * the pages again, so opening the step and pressing "Save" is all it takes.
 */
import 'server-only';

import { fetchLinkPreview, type LinkPreview } from '@/lib/link-preview';
import { rateLimit } from '@/lib/rate-limit';
import type { Role, RoleLink } from '@/lib/validation/mindsetter';

/** Pages read per save. Links without a picture go first. */
const MAX_PAGES_PER_SAVE = 10;
/** How long a save may wait for other people's sites. Whatever hasn't answered keeps the preview it
 * had. Typical pages answer within a second, and they are read in parallel. */
const BUDGET_MS = 3_000;
/** Saves that may read pages, per profile: the limit on the form's own preview action would
 * otherwise be easy to walk around by saving in a loop. Past it a save just skips the refresh. */
const REFRESH_LIMIT = { limit: 10, window: '10 m' } as const;

/**
 * The same roles with up-to-date link previews. Never throws and never removes anything: a page
 * that can't be read leaves its link exactly as it was, so a save can't fail or lose a picture over
 * someone else's site. The label is kept too, since the member may have written it.
 */
export async function refreshRoleLinkPreviews(roles: Role[], profileId: string): Promise<Role[]> {
  const links = roles.flatMap((role) => role.links);
  const urls = [
    ...new Set([
      ...links.filter((link) => !link.ogImage).map((link) => link.url),
      ...links.map((link) => link.url),
    ]),
  ].slice(0, MAX_PAGES_PER_SAVE);
  if (urls.length === 0) return roles;

  try {
    const { success } = await rateLimit(`roles:preview-refresh:${profileId}`, REFRESH_LIMIT);
    if (!success) return roles;
  } catch (error) {
    console.error('[role-link-previews] rate limit check failed:', error);
    return roles;
  }

  const previews = new Map<string, LinkPreview>();
  const budget = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(
      urls.map(async (url) => {
        const preview = await fetchLinkPreview(url, budget.signal); // never throws
        if (preview) previews.set(url, preview);
      }),
    ),
    new Promise((resolve) => {
      timer = setTimeout(resolve, BUDGET_MS);
    }),
  ]);
  clearTimeout(timer);
  budget.abort(); // drops the pages that didn't make it, rather than leaving them downloading.

  return roles.map((role) => ({
    ...role,
    links: role.links.map((link) => mergePreview(link, previews.get(link.url))),
  }));
}

function mergePreview(link: RoleLink, preview: LinkPreview | undefined): RoleLink {
  if (!preview) return link;
  return {
    ...link,
    ogTitle: link.ogTitle || preview.ogTitle,
    ogImage: preview.ogImage ?? link.ogImage,
    mediaType: preview.mediaType,
    siteName: preview.siteName ?? link.siteName,
    favicon: preview.favicon ?? link.favicon,
  };
}
