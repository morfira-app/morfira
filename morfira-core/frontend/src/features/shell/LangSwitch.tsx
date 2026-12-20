// DE/EN switch; the choice is stored by the i18n provider.

import { useT, type Lang } from '../../lib/i18n'
import { SegmentedControl } from '../ui/primitives'

const OPTIONS = ['DE', 'EN'] as const

export function LangSwitch() {
  const { lang, setLang, t } = useT()
  return (
    <div role="group" aria-label={t('lang.label')} title={t('lang.label')}>
      <SegmentedControl
        options={OPTIONS}
        value={lang === 'de' ? 'DE' : 'EN'}
        onChange={(value) => setLang(value.toLowerCase() as Lang)}
      />
    </div>
  )
}
