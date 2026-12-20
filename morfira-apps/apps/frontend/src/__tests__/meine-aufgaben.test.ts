// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { taskTarget, type TaskItem } from '../features/elements/task-list/task-list.js';
import { commentMissing } from '../features/elements/workflow-interaction/task-form.js';
import { notificationTarget } from '../features/notifications/notifications-store.js';

const item = (extra: Partial<TaskItem> = {}): TaskItem => ({
  runId: 7,
  workflowId: 10,
  workflowName: 'Angebotsfreigabe',
  nodeId: 'a',
  type: 'user_interaction',
  label: 'Angebot prüfen',
  message: null,
  pageSlug: null,
  assignTo: null,
  startedBy: null,
  waitingSince: null,
  ...extra,
});

describe('Meine Aufgaben (ADR 0416)', () => {
  it('die Seite des Schritts gewinnt, sonst die des Elements je Art', () => {
    const cfg = { pageSlug: 'aufgaben', approvalPageSlug: 'freigaben' };
    expect(taskTarget(item({ pageSlug: 'pruefen' }), 'dach', cfg)).toBe('/dach/pruefen?runId=7');
    expect(taskTarget(item(), 'dach', cfg)).toBe('/dach/aufgaben?runId=7');
    expect(taskTarget(item({ type: 'approval' }), 'dach', cfg)).toBe('/dach/freigaben?runId=7');
  });

  it('ohne Seite oder mit fremden Zeichen kein Ziel', () => {
    expect(taskTarget(item(), 'dach', {})).toBeNull();
    expect(taskTarget(item({ pageSlug: '../admin' }), 'dach', {})).toBeNull();
    expect(taskTarget(item({ pageSlug: 'x' }), undefined, {})).toBeNull();
  });

  it('Begründung: Pflicht nach Schritt und Entscheidung', () => {
    expect(commentMissing('reject', 'rejected', '')).toBe(true);
    expect(commentMissing('reject', 'released', '')).toBe(false);
    expect(commentMissing('always', 'released', '  ')).toBe(true);
    expect(commentMissing('always', 'released', 'ok')).toBe(false);
    expect(commentMissing(undefined, 'rejected', '')).toBe(false);
  });

  it('eine Benachrichtigung führt nur auf eine Adresse dieser Anwendung', () => {
    expect(notificationTarget('/dach/pruefen?runId=7')).toBe('/dach/pruefen?runId=7');
    expect(notificationTarget('//boese.example/x')).toBeNull();
    expect(notificationTarget('https://boese.example')).toBeNull();
    expect(notificationTarget(undefined)).toBeNull();
  });
});
