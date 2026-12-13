import { describe, expect, it } from 'vitest'
import { cn } from './cn'

describe('cn', () => {
  it('preserves semantic font-size tokens alongside semantic text color tokens', () => {
    expect(cn('font-mono text-code', 'bg-subtle/70 text-fg')).toBe(
      'font-mono text-code bg-subtle/70 text-fg'
    )
    expect(cn('text-caption text-fg-muted', 'text-danger')).toBe('text-caption text-danger')
  })

  it('still resolves conflicting font-size tokens in order', () => {
    expect(cn('text-body', 'text-code')).toBe('text-code')
  })
})
