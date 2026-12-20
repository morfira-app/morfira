import { renderIcon } from './registry.js';

interface Props {
  /** Stored icon value `"<setId>:<name>"`. */
  value: string | undefined;
  className?: string;
}

/**
 * Renders a registered icon, or nothing when the value is empty/unknown.
 * Callers that need a fallback (e.g. an initial letter) should check
 * `parseIconValue`/`renderIcon` themselves.
 */
export default function Icon({ value, className }: Props) {
  return <>{renderIcon(value, className)}</>;
}
