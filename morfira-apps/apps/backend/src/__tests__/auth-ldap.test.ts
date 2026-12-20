import { describe, it, expect } from 'vitest';
import {
  escapeLdapFilter,
  buildUserFilter,
  extractCn,
  identityFromEntry,
} from '../services/auth/providers/ldap.js';

describe('ldap pure helpers (G3)', () => {
  it('escapes LDAP filter special characters (injection guard)', () => {
    expect(escapeLdapFilter('a*b(c)\\d')).toBe('a\\2ab\\28c\\29\\5cd');
    expect(escapeLdapFilter('normal')).toBe('normal');
  });

  it('substitutes and escapes the username into the filter template', () => {
    expect(buildUserFilter('(uid={{username}})', 'erika')).toBe('(uid=erika)');
    expect(buildUserFilter('(sAMAccountName={{username}})', 'a)b')).toBe('(sAMAccountName=a\\29b)');
  });

  it('extracts the CN from a DN', () => {
    expect(extractCn('CN=Admins,OU=Groups,DC=x')).toBe('Admins');
    expect(extractCn('cn=lower,dc=x')).toBe('lower');
    expect(extractCn('OU=NoCn')).toBeNull();
  });

  it('maps an entry to the identity; admin via CN match', () => {
    const opts = { displayNameAttr: 'displayName', groupsAttr: 'memberOf', adminGroups: ['Admins'] };
    const id = identityFromEntry(
      'erika',
      { displayName: 'Erika M', memberOf: ['CN=Admins,OU=G,DC=x', 'CN=Users,DC=x'] },
      opts
    );
    expect(id).toEqual({
      username: 'erika',
      displayName: 'Erika M',
      isAdmin: true,
      groups: ['CN=Admins,OU=G,DC=x', 'CN=Users,DC=x'],
    });
  });

  it('matches admin by full DN too and normalizes a single group to an array', () => {
    const opts = { displayNameAttr: 'displayName', groupsAttr: 'memberOf', adminGroups: ['CN=Ops,DC=x'] };
    const id = identityFromEntry('svc', { memberOf: 'CN=Ops,DC=x' }, opts);
    expect(id.isAdmin).toBe(true);
    expect(id.groups).toEqual(['CN=Ops,DC=x']);
    expect(id.displayName).toBe('svc'); // falls back to the username without a displayName attr
  });

  it('stays non-admin without a matching group', () => {
    const opts = { displayNameAttr: 'displayName', groupsAttr: 'memberOf', adminGroups: ['Admins'] };
    const id = identityFromEntry('joe', { memberOf: ['CN=Users,DC=x'] }, opts);
    expect(id.isAdmin).toBe(false);
  });
});
