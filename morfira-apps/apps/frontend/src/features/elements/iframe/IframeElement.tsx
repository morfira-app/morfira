import { useTranslation } from 'react-i18next';

import { usePageContext } from '../../page-context/use-page-context.js';
import type { ElementProps } from '../registry.js';

interface IframeConfig {
  url?: string;
  heightPx?: number;
  allowedDomains?: string[];
  allowScripts?: boolean;
  allowSameOrigin?: boolean;
  allowForms?: boolean;
  allowPopups?: boolean;
}

/**
 * Validates an embed URL: must be http(s), and — when `allowedDomains` is non-empty — its host
 * must equal or be a subdomain of one of them. Pure + unit-tested (security-relevant).
 */
export function isEmbedAllowed(rawUrl: string, allowedDomains: string[] | undefined): boolean {
  let host: string;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!allowedDomains || allowedDomains.length === 0) return true;
  return allowedDomains.some((d) => {
    const dom = d.trim().toLowerCase();
    return dom !== '' && (host === dom || host.endsWith(`.${dom}`));
  });
}

/**
 * Builds the sandbox attribute. `allow-scripts` + `allow-same-origin` together let the embedded
 * document remove its own sandbox attribute (full escape) — that combination is hard-blocked:
 * scripts win, same-origin is dropped. Pure + unit-tested (security-relevant).
 */
export function buildSandbox(config: IframeConfig): string {
  const tokens: string[] = [];
  if (config.allowScripts) tokens.push('allow-scripts');
  if (config.allowSameOrigin && !config.allowScripts) tokens.push('allow-same-origin');
  if (config.allowForms) tokens.push('allow-forms');
  if (config.allowPopups) tokens.push('allow-popups');
  return tokens.join(' ');
}

export default function IframeElement({ element }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as IframeConfig;
  const ctx = usePageContext();
  const url = ctx.resolve(config.url ?? '');
  const height = config.heightPx ?? 400;

  if (!url || !isEmbedAllowed(url, config.allowedDomains)) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-red-500 dark:text-red-400 bg-red-50 dark:bg-red-950/40 rounded-lg border border-red-100 p-3">
        {url ? t('elements.iframeBlocked', { url }) : t('elements.iframeNoUrl')}
      </div>
    );
  }

  return (
    <iframe
      src={url}
      title={element.ref_name ?? 'embed'}
      sandbox={buildSandbox(config)}
      referrerPolicy="no-referrer"
      className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
      style={{ height: `${height}px` }}
    />
  );
}
