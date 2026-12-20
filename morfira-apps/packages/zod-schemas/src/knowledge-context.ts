import { z } from 'zod';

/**
 * Create a note from the business app, anchored to a table, field or record (Knowledge expansion M4,
 * ADR 0349). The server builds the address from these details — with the app's abbreviation.
 */
export const createKnowledgeContextNoteSchema = z.object({
  collection: z.string().min(1).max(130),
  field: z.string().min(1).max(63).optional(),
  recordKey: z.string().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(200),
});
export type CreateKnowledgeContextNoteInput = z.infer<typeof createKnowledgeContextNoteSchema>;

/**
 * Re-attach a dead anchor to an existing app, table or field at the same level
 * (Knowledge expansion M4b, ADR 0350). The server checks whether `from` is dead and `to` exists.
 */
export const retargetKnowledgeAnchorSchema = z.object({
  from: z.string().trim().min(5).max(400),
  to: z.string().trim().min(5).max(400),
});
export type RetargetKnowledgeAnchorInput = z.infer<typeof retargetKnowledgeAnchorSchema>;

/**
 * The interview (Knowledge expansion M8, ADR 0351): the questions about a table. `app` is the abbreviation of the
 * app that owns the table — empty = the app the element is in. The server checks whether the person
 * may see the table.
 */
export const interviewQuestionsSchema = z.object({
  pageId: z.number().int().positive(),
  elementId: z.number().int(),
  app: z.string().trim().min(1).max(100).optional(),
  table: z.string().trim().min(1).max(63),
});
export type InterviewQuestionsInput = z.infer<typeof interviewQuestionsSchema>;

/** Record an answer — as a note in the person's own words. */
export const interviewAnswerSchema = interviewQuestionsSchema.extend({
  key: z.string().trim().min(1).max(300),
  title: z.string().trim().min(1).max(200),
  question: z.string().trim().min(1).max(1000),
  answer: z.string().trim().min(1).max(20_000),
});
export type InterviewAnswerInput = z.infer<typeof interviewAnswerSchema>;
