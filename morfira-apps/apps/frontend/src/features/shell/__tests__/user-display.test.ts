// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { accountTypeKey, clearanceKey, userInitials } from '../user-display.js';

describe('userInitials', () => {
  it('nimmt die ersten Buchstaben der ersten beiden Wörter des Anzeigenamens', () => {
    expect(userInitials('Erika Mustermann', 'erika')).toBe('EM');
  });

  it('nutzt bei einem einzelnen Wort die ersten beiden Buchstaben', () => {
    expect(userInitials('Erika', 'erika')).toBe('ER');
  });

  it('fällt auf den Benutzernamen zurück, wenn kein Anzeigename gesetzt ist', () => {
    expect(userInitials('   ', 'admin')).toBe('AD');
  });

  it('liefert nie einen leeren String', () => {
    expect(userInitials('', '')).toBe('?');
  });
});

describe('accountTypeKey', () => {
  it('mappt bekannte Provider auf ihren Key', () => {
    expect(accountTypeKey('local')).toBe('userMenu.accountType.local');
    expect(accountTypeKey('oidc')).toBe('userMenu.accountType.oidc');
  });

  it('fällt bei unbekanntem Provider auf den Fallback-Key zurück', () => {
    expect(accountTypeKey('saml')).toBe('userMenu.accountType.fallback');
  });
});

describe('clearanceKey', () => {
  it('priorisiert Super-Admin vor Admin', () => {
    expect(clearanceKey({ isAdmin: true, isSuperAdmin: true })).toBe(
      'userMenu.clearance.superAdmin'
    );
  });

  it('erkennt reine Admins', () => {
    expect(clearanceKey({ isAdmin: true, isSuperAdmin: false })).toBe('userMenu.clearance.admin');
  });

  it('liefert für normale Nutzer den User-Key', () => {
    expect(clearanceKey({ isAdmin: false, isSuperAdmin: false })).toBe('userMenu.clearance.user');
  });
});
