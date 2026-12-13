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

  it('resolves conflicting semantic radius tokens including rounded-full and rounded-nested', () => {
    expect(cn('rounded-card', 'rounded-menu')).toBe('rounded-menu')
    expect(cn('rounded-control', 'rounded-full')).toBe('rounded-full')
    expect(cn('rounded-control', 'rounded-nested')).toBe('rounded-nested')
  })

  it('resolves concentric padding overrides cleanly with standard padding utilities', () => {
    expect(cn('rounded-menu concentric-p-1.5', 'p-0')).toBe('rounded-menu p-0')
    expect(cn('p-0', 'concentric-p-2')).toBe('concentric-p-2')
    expect(cn('concentric-inset-2', 'concentric-inset-3')).toBe('concentric-inset-3')
  })
})
