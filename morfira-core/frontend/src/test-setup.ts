import '@testing-library/jest-dom'
import { beforeEach } from 'vitest'

// Tests render in German by default (the stored language choice wins over the browser
// language); a test that needs another language sets `morfira-core.lang` itself.
beforeEach(() => {
  localStorage.setItem('morfira-core.lang', 'de')
})
