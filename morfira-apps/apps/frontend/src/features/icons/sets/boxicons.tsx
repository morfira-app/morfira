import 'boxicons/css/boxicons.min.css';
import { registerIconSet } from '../registry.js';
import { BOXICON_NAMES } from '@morfira/builder-shared';

/**
 * Boxicons (https://boxicons.com) as a web-font icon set. Each name is a class
 * token (`bx-home`, `bxs-home`, `bxl-github`); rendering only needs the base
 * `bx` class plus the token, so there is no per-icon bundle cost.
 */
registerIconSet({
  id: 'boxicons',
  label: 'Boxicons',
  names: BOXICON_NAMES,
  render: (name, className) => <i className={['bx', name, className].filter(Boolean).join(' ')} />,
});
