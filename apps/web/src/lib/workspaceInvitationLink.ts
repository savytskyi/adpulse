import type { Location } from 'react-router-dom';

const NAME = 'workspaceInvite';
type Address = Pick<Location, 'pathname' | 'search' | 'hash'>;

const withoutToken = (part: string) => {
  const params = new URLSearchParams(part.slice(1));
  params.delete(NAME);
  return params.toString();
};

/** The token of an invitation link. It is behind `#`, which a browser sends to nobody. Older links have it in the query. */
export function readWorkspaceInvitation({ pathname, search, hash }: Address): string | null {
  if (pathname !== '/app/settings') return null;
  return new URLSearchParams(hash.slice(1)).get(NAME) || new URLSearchParams(search).get(NAME);
}

/** The same page with the token only behind `#`, or null when it is there already. */
export function moveWorkspaceInvitation(address: Address): { search: string; hash: string } | null {
  const token = readWorkspaceInvitation(address);
  return token && new URLSearchParams(address.search).has(NAME) ? { search: withoutToken(address.search), hash: new URLSearchParams({ [NAME]: token }).toString() } : null;
}

export const removeWorkspaceInvitation = ({ search, hash }: Address) => ({ search: withoutToken(search), hash: withoutToken(hash) });
