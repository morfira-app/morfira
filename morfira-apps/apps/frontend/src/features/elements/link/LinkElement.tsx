import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useAkzent } from '../akzent.js';
import type { ElementProps } from '../registry.js';
import { sanitizeUrl } from '../table/formatters.js';

interface LinkConfig {
  label?: string;
  url?: string;
  target?: '_self' | '_blank';
  variant?: 'link' | 'button';
}

/**
 * On the tablet (narrower than `lg` or operated by finger) the link is a 44 px target (finding BA13): as
 * inline text it measured one line of 20 px. Only these variants — on the desktop not a pixel changes.
 */
const FINGER_VERWEIS =
  'max-lg:inline-flex max-lg:min-h-11 max-lg:min-w-11 max-lg:items-center ' +
  'pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center';
/** The link as a button is 36 px high — on the tablet 44 px, like the other buttons (ADR 0476). */
const FINGER_KNOPF = 'max-lg:min-h-11 pointer-coarse:min-h-11';

export default function LinkElement({ element }: ElementProps) {
  const config = element.config as unknown as LinkConfig;
  const ctx = usePageContext();
  const label = useResolvedTemplate(config.label ?? '');
  // The address is token-capable and thus determinable from outside (`${params.next}`): the same check as
  // the link formatter of the table (ADR 0173). If it fails, the label stays as text.
  const url = sanitizeUrl(ctx.resolve(config.url ?? '#'));
  const target = config.target ?? '_self';
  // The app's accent from look generation 2 on, otherwise the previous blue (ADR 0475).
  const akzent = useAkzent();

  const className =
    config.variant === 'button'
      ? `inline-flex items-center px-4 py-2 rounded-lg text-sm font-medium ${akzent('knopf')} transition-colors ${FINGER_KNOPF}`
      : `text-sm ${akzent('verweis')} hover:underline ${FINGER_VERWEIS}`;

  if (url === null) return <span className="text-sm text-content">{label}</span>;

  return (
    <a
      href={url}
      target={target}
      rel={target === '_blank' ? 'noopener noreferrer' : undefined}
      className={className}
    >
      {label || url}
    </a>
  );
}
