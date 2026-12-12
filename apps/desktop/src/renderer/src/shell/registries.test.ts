import { describe, expect, it } from 'vitest'
import { ContributionRegistry } from './registries'

describe('ContributionRegistry', () => {
  it('registers ordered contributions and prevents duplicate ids', () => {
    const reg = new ContributionRegistry<{ id: string; order: number; label: string }>()
    reg.register({ id: 'b', order: 20, label: 'B' })
    reg.register({ id: 'a', order: 10, label: 'A' })
    expect(reg.list().map((x) => x.id)).toEqual(['a', 'b'])
    expect(() => reg.register({ id: 'a', order: 5, label: 'dup' })).toThrow()
  })
})
