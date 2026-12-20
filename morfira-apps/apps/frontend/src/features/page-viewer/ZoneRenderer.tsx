import { useState, type ReactNode } from 'react';
import type { LayoutZone, PageElement } from '@morfira/types';

interface Props {
  zone: LayoutZone;
  elements: PageElement[];
  children: (elementId: number) => ReactNode;
}

export function ZoneRenderer({ zone, elements, children }: Props) {
  const [activeTab, setActiveTab] = useState(0);

  const labelFor = (id: number, idx: number) => {
    const el = elements.find((e) => e.id === id);
    return (el?.config as { title?: string } | undefined)?.title ?? `Tab ${idx + 1}`;
  };

  if (zone.mode === 'tabs') {
    const currentId = zone.itemIds[activeTab];
    return (
      <div className="h-full flex flex-col">
        <div className="flex border-b border-gray-200 dark:border-gray-700 shrink-0">
          {zone.itemIds.map((id, idx) => (
            <button
              key={id}
              onClick={() => setActiveTab(idx)}
              className={[
                'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                idx === activeTab
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200',
              ].join(' ')}
            >
              {labelFor(id, idx)}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-auto pt-3">
          {currentId !== undefined && children(currentId)}
        </div>
      </div>
    );
  }

  if (zone.mode === 'accordion') {
    return (
      <div className="space-y-1 h-full overflow-auto">
        {zone.itemIds.map((id, idx) => (
          <AccordionSection key={id} label={labelFor(id, idx)} defaultOpen={idx === 0}>
            {children(id)}
          </AccordionSection>
        ))}
      </div>
    );
  }

  // Stacked mode
  return (
    <div className="space-y-4 h-full overflow-auto">
      {zone.itemIds.map((id) => (
        <div key={id}>{children(id)}</div>
      ))}
    </div>
  );
}

function AccordionSection({
  label,
  defaultOpen,
  children,
}: {
  label: string;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-4 py-2 bg-gray-50 dark:bg-gray-900 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
      >
        {label}
        <span className="text-gray-400 dark:text-gray-500">{open ? '▲' : '▼'}</span>
      </button>
      {open && <div className="p-3">{children}</div>}
    </div>
  );
}
