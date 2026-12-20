import { describe, it, expect } from 'vitest';
import {
  AI_RUNTIME_MAX_MESSAGES,
  AI_RUNTIME_MAX_TOTAL_CHARS,
  aiRuntimeChatSchema,
} from '@morfira/zod-schemas';
import { trimChatHistory, type ChatTurn } from '../chat-history.js';
import { buildAiFillUserPrompt, fitAiFillRows } from '../../spreadsheet/ai-fill.js';

/**
 * The interface itself observes the length limits of the runtime AI (ADR 0176) — a long
 * conversation or a wide sheet should be shortened, not fail on the server's 400.
 * Checked against the server's schema, not against an assumption of its own.
 */

const frage = (content: string): ChatTurn => ({ role: 'user', content });
const antwort = (content: string): ChatTurn => ({ role: 'assistant', content });

describe('trimChatHistory', () => {
  it('kürzt einen langen Verlauf auf das, was der Server annimmt — die jüngsten zuerst', () => {
    const verlauf: ChatTurn[] = [];
    for (let i = 0; i < 80; i++) {
      verlauf.push(frage(`Frage ${i} ${'x'.repeat(3000)}`), antwort(`Antwort ${i}`));
    }
    verlauf.push(frage('letzte Frage'));

    const gekuerzt = trimChatHistory(verlauf);

    expect(aiRuntimeChatSchema.safeParse({ messages: gekuerzt }).success).toBe(true);
    expect(gekuerzt.at(-1)?.content).toBe('letzte Frage');
    expect(gekuerzt[0]?.role, 'der Verlauf beginnt mit einer Frage').toBe('user');
    expect(gekuerzt.length).toBeLessThanOrEqual(AI_RUNTIME_MAX_MESSAGES);
    expect(gekuerzt.reduce((s, m) => s + m.content.length, 0)).toBeLessThanOrEqual(
      AI_RUNTIME_MAX_TOTAL_CHARS
    );
  });

  it('lässt leere Antworten weg — der Server lehnt sie ab', () => {
    const gekuerzt = trimChatHistory([frage('a'), antwort(''), frage('b')]);
    expect(gekuerzt).toEqual([frage('a'), frage('b')]);
  });

  it('lässt einen kurzen Verlauf unverändert', () => {
    const verlauf = [frage('a'), antwort('b'), frage('c')];
    expect(trimChatHistory(verlauf)).toEqual(verlauf);
  });
});

describe('fitAiFillRows', () => {
  it('nimmt nur so viele Zeilen, wie in eine Nachricht passen', () => {
    const zeilen = Array.from({ length: 200 }, (_, i) => ({
      nr: i,
      beschreibung: 'y'.repeat(600),
    }));

    const passend = fitAiFillRows('Kategorie ergänzen', zeilen);
    const prompt = buildAiFillUserPrompt('Kategorie ergänzen', passend);

    expect(passend.length).toBeGreaterThan(0);
    expect(passend.length).toBeLessThan(zeilen.length);
    expect(prompt.length).toBeLessThanOrEqual(50_000);
    expect(passend[0]).toBe(zeilen[0]);
  });

  it('lässt schmale Blätter vollständig', () => {
    const zeilen = Array.from({ length: 200 }, (_, i) => ({ nr: i, name: `Posten ${i}` }));
    expect(fitAiFillRows('Kategorie ergänzen', zeilen)).toHaveLength(200);
  });
});
