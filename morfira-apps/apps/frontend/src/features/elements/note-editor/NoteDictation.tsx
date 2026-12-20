import DiktatKnopf from '../../shared/DiktatKnopf.js';

interface Props {
  appId: number;
  pageId: number;
  elementId: number;
  /** Puts the dictated text at the caret — as if typed. */
  onText: (text: string) => void;
}

/**
 * Dictation button in the notebook's bar (ADR 0522) — the shared button (`DiktatKnopf`) with
 * the routes of this element: dictation applies only where the element carries `aiAssist`.
 */
export default function NoteDictation({ appId, pageId, elementId, onText }: Props) {
  return (
    <DiktatKnopf
      statusPfad={`/api/apps/${appId}/ai/dictation/status`}
      statusKey={['dictation-status', appId]}
      sendePfad={(sprache) =>
        `/api/apps/${appId}/ai/dictation?pageId=${pageId}&elementId=${elementId}` +
        (sprache ? `&language=${sprache}` : '')
      }
      onText={onText}
    />
  );
}
