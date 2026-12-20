import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { DndContextProps } from '@dnd-kit/core';

type DndAccessibility = NonNullable<DndContextProps['accessibility']>;

/**
 * The screen-reader texts of a drag-and-drop area in the reader's language (Mehrsprachigkeit AP12).
 *
 * `@dnd-kit` describes every draggable item with a fixed English instruction (“To pick up a
 * draggable item, press the space bar …”) and announces each move in English, naming internal
 * ids (“Draggable item el-17 was dropped over droppable area slot-3”). Every `<DndContext>` takes
 * `accessibility={useDndAccessibility()}` — or, like the calendar, its own texts naming the target.
 * The generic texts name no id: an internal id helps nobody who listens.
 * Guard: `dnd-accessibility.test.ts`.
 */
export function dndAccessibility(t: TFunction): DndAccessibility {
  return {
    screenReaderInstructions: { draggable: t('dragDrop.instructions') },
    announcements: {
      onDragStart: () => t('dragDrop.pickedUp'),
      onDragOver: ({ over }) => (over ? t('dragDrop.over') : t('dragDrop.notOver')),
      onDragEnd: ({ over }) => (over ? t('dragDrop.dropped') : t('dragDrop.droppedNowhere')),
      onDragCancel: () => t('dragDrop.cancelled'),
    },
  };
}

/** `dndAccessibility` in the current language — stable until the language changes. */
export function useDndAccessibility(): DndAccessibility {
  const { t } = useTranslation();
  return useMemo(() => dndAccessibility(t), [t]);
}
