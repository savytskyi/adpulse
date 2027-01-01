import { moveWorkspaceInvitation, readWorkspaceInvitation, removeWorkspaceInvitation } from './workspaceInvitationLink';

const at = (search: string, hash: string, pathname = '/app/settings') => ({ pathname, search, hash });

it('reads the token behind the # and the one of an older link, only on the settings page', () => {
  expect(readWorkspaceInvitation(at('', '#workspaceInvite=new'))).toBe('new');
  expect(readWorkspaceInvitation(at('?workspaceInvite=old', ''))).toBe('old');
  expect(readWorkspaceInvitation(at('', '#team'))).toBeNull();
  expect(readWorkspaceInvitation(at('', '#workspaceInvite=new', '/app/insights'))).toBeNull();
});

it('takes the token of an older link out of the query, and both out after the acceptance', () => {
  expect(moveWorkspaceInvitation(at('?a=1&workspaceInvite=old', ''))).toEqual({ search: 'a=1', hash: 'workspaceInvite=old' });
  expect(moveWorkspaceInvitation(at('?a=1', '#workspaceInvite=new'))).toBeNull();
  expect(removeWorkspaceInvitation(at('?a=1&workspaceInvite=old', '#workspaceInvite=old'))).toEqual({ search: 'a=1', hash: '' });
});
