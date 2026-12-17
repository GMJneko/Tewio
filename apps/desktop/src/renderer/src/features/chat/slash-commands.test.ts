import { describe, expect, it } from 'vitest'
import { applySlashCommand, extractSlashQuery, filterSlashCommands } from './slash-commands'
import type { CommandInfo } from '@renderer/sdk/runtime-types'

describe('composer slash commands', () => {
  it.each([
    ['', 0],
    [' /foo', 4],
    ['text /foo', 9],
    ['//host', 2],
    ['/foo', 0],
    ['/foo args', 5],
    ['/foo\nargs', 5],
    ['/foo\targs', 5]
  ] as const)('ignores %s at caret %i', (text, caret) => {
    expect(extractSlashQuery(text, caret)).toBeNull()
  })

  it('replaces the full name and preserves arguments when the caret is inside a token', () => {
    expect(extractSlashQuery('/', 1)).toEqual({ query: '', replaceEnd: 1 })
    const text = '/skill:old one\ntwo'
    const match = extractSlashQuery(text, 7)!
    expect(match).toEqual({ query: 'skill:', replaceEnd: 10 })
    expect(applySlashCommand(text, 'skill:new', match.replaceEnd)).toEqual({
      text: '/skill:new one\ntwo',
      caret: 11
    })
    expect(applySlashCommand('/co', 'compact', 3)).toEqual({ text: '/compact ', caret: 9 })
  })

  it('ranks exact, prefix, substring and description matches, preserving Pi ordering within groups', () => {
    const commands: CommandInfo[] = [
      { name: 'compact', source: 'builtin', description: 'Summarize notes' },
      { name: 'skill:notes', source: 'skill' },
      { name: 'notes:2', source: 'extension' },
      { name: 'notes', source: 'prompt' }
    ]
    expect(filterSlashCommands(commands, '')).toEqual(commands)
    expect(filterSlashCommands(commands, 'NOTES').map((c) => c.name)).toEqual([
      'notes',
      'notes:2',
      'skill:notes',
      'compact'
    ])
    expect(filterSlashCommands(commands, 'etc/hosts')).toEqual([])
  })
})
