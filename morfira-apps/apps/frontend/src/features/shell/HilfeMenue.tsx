import { useTranslation } from 'react-i18next';
import { BookOpen, CircleHelp, FileQuestion, LifeBuoy } from 'lucide-react';
import { HeaderMenu, HeaderMenuItem } from './HeaderMenu.js';

/**
 * Help and support under one button (ADR 0338). Help center and “Session & Diagnose” stood as two
 * icons next to each other — both answer the same question: “I'm stuck.”
 *
 * If the displayed page has an end-user help, it stands as the first entry here (ADR 0364) and a
 * dot on the button says that it exists — the “?” on the page needed a row of its own for that.
 * Without `onSeitenhilfe` (page help), entry and dot are missing.
 */
export function HilfeMenue({
  knopfClassName,
  onHilfe,
  onSession,
  onSeitenhilfe,
}: {
  knopfClassName: string;
  onHilfe: () => void;
  onSession: () => void;
  onSeitenhilfe?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <HeaderMenu
      label={t('shell.helpMenu')}
      testId="hilfe-menue"
      knopfClassName={knopfClassName}
      knopf={
        <span className="relative inline-flex">
          <CircleHelp className="h-4 w-4" />
          {onSeitenhilfe && (
            <span
              aria-hidden="true"
              data-testid="seitenhilfe-punkt"
              className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--accent-linie,var(--app-accent,#2563eb))]"
            />
          )}
        </span>
      }
    >
      {(schliesse) => (
        <>
          {onSeitenhilfe && (
            <HeaderMenuItem
              icon={<FileQuestion className="h-4 w-4" />}
              label={t('pageHelp.menuItem')}
              testId="seitenhilfe-oeffnen"
              onClick={() => {
                schliesse();
                onSeitenhilfe();
              }}
            />
          )}
          <HeaderMenuItem
            icon={<BookOpen className="h-4 w-4" />}
            label={t('helpCenter.title')}
            testId="hilfe-center-oeffnen"
            onClick={() => {
              schliesse();
              onHilfe();
            }}
          />
          <HeaderMenuItem
            icon={<LifeBuoy className="h-4 w-4" />}
            label={t('session.open')}
            testId="session-oeffnen"
            onClick={() => {
              schliesse();
              onSession();
            }}
          />
        </>
      )}
    </HeaderMenu>
  );
}
