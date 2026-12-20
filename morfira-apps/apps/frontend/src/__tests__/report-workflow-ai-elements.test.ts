// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { getElement } from '../features/elements/registry.js';
import { workflowStatusClass } from '../features/elements/workflow/workflow-status-style.js';

describe('report/workflow/AI element registrations', () => {
  const types = ['pdf-preview', 'workflow-status', 'workflow-trigger', 'ai-chat', 'ai-summary'];

  it('registers every type with a matching config scope', () => {
    for (const type of types) {
      const reg = getElement(type);
      expect(reg, `${type} registered`).toBeDefined();
      expect(reg?.configScope).toBe(`element.${type}`);
    }
  });
});

describe('workflowStatusClass', () => {
  it('maps run/step states to distinct badge palettes', () => {
    expect(workflowStatusClass('success')).toContain('green');
    expect(workflowStatusClass('completed')).toContain('green');
    expect(workflowStatusClass('running')).toContain('blue');
    expect(workflowStatusClass('waiting')).toContain('amber');
    expect(workflowStatusClass('error')).toContain('red');
    expect(workflowStatusClass('failed')).toContain('red');
    expect(workflowStatusClass('aborted')).toContain('gray');
  });

  it('falls back to a neutral palette for unknown states', () => {
    expect(workflowStatusClass('whatever')).toContain('gray');
  });
});
