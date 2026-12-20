// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  ATTACHMENT_SCHEME,
  attachmentName,
  isAttachmentRef,
  parseEmbeds,
  renderEmbeds,
} from '../attachment-embeds.js';
import { renderWikilinks } from '../MarkdownPreview.js';

/**
 * Embed (`![[datei.png]]`) versus link (`[[titel]]`) — the exclamation mark is the whole
 * difference, and it decides whether a line becomes an image or bold text.
 */
describe('Anhang-Einbettungen (K8)', () => {
  it('erkennt eine Einbettung und nicht den Verweis daneben', () => {
    expect(parseEmbeds('Siehe [[Onboarding]] und ![[plan.png]].')).toEqual(['plan.png']);
  });

  it('nennt jeden Dateinamen einmal, in Reihenfolge des Auftretens', () => {
    expect(parseEmbeds('![[b.png]] ![[a.png]] ![[b.png]]')).toEqual(['b.png', 'a.png']);
  });

  it('findet nichts in einem Text ohne Einbettung', () => {
    expect(parseEmbeds('Nur [[Verweise]] und Text.')).toEqual([]);
    expect(parseEmbeds('')).toEqual([]);
  });

  it('schreibt eine Einbettung als Markdown-Bild mit auflösbarer Adresse', () => {
    expect(renderEmbeds('![[plan.png]]')).toBe(`![plan.png](${ATTACHMENT_SCHEME}plan.png)`);
  });

  it('lässt Verweise beim Umschreiben unangetastet', () => {
    expect(renderEmbeds('[[Onboarding]]')).toBe('[[Onboarding]]');
  });

  it('erkennt eine noch nicht aufgelöste Adresse und liest den Namen daraus', () => {
    expect(isAttachmentRef(`${ATTACHMENT_SCHEME}a.png`)).toBe(true);
    expect(isAttachmentRef('https://example.test/a.png')).toBe(false);
    expect(isAttachmentRef(undefined)).toBe(false);
    expect(attachmentName(`${ATTACHMENT_SCHEME}a.png`)).toBe('a.png');
  });

  it('die Reihenfolge Einbettung-vor-Verweis ist zwingend', () => {
    // The other way round, `![[plan.png]]` would become `!**plan.png**` — the file name would stand bold in the text and
    // the embed would be irretrievably lost.
    expect(renderWikilinks(renderEmbeds('![[plan.png]]'))).toContain(ATTACHMENT_SCHEME);
    expect(renderEmbeds(renderWikilinks('![[plan.png]]'))).not.toContain(ATTACHMENT_SCHEME);
  });
});

describe('Einbettungen mit Leerzeichen und Nicht-Bildern (ADR 0226)', () => {
  it('kodiert den Namen in der Adresse und gibt ihn unverändert zurück', () => {
    const md = renderEmbeds('![[Angebot Schmidt.pdf]]');
    expect(md).toBe(`![Angebot Schmidt.pdf](${ATTACHMENT_SCHEME}Angebot%20Schmidt.pdf)`);
    expect(attachmentName(`${ATTACHMENT_SCHEME}Angebot%20Schmidt.pdf`)).toBe('Angebot Schmidt.pdf');
  });
});
