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
      ? `inline-flex items-center px-4 py-2 rounded-lg text-sm font-medium ${akzent('knopf')} transition-colors`
      : `text-sm ${akzent('verweis')} hover:underline`;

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
