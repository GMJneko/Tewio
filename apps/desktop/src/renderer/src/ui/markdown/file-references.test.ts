import { describe, expect, it } from 'vitest'
import { candidates, parseReference } from './file-references'

describe('Markdown file references', () => {
  it.each([
    ['src/main.ts:42:3', 'src/main.ts', 42],
    ['D:\\work\\hello.md#L12-L14', 'D:\\work\\hello.md', 12],
    ['file:///Users/me/one%20two.txt:8', '/Users/me/one two.txt', 8],
    ['../示例.md#intro', '../示例.md', undefined],
    ['~/notes.txt', '~/notes.txt', undefined]
  ])('opens %s at its requested line', (raw, path, line) => {
    expect(parseReference(raw)).toEqual({ path, line })
  })
  it.each([
    '#anchor',
    'javascript:alert(1)',
    'https://host.com/a.ts',
    '//other/path',
    'file://server/item',
    'data:text/plain,abc',
    'bad%ZZ.md'
  ])('does not open %s as a file', (raw) => {
    expect(parseReference(raw)).toBeNull()
  })
  it('finds standalone paths without mistaking addresses for files', () => {
    expect(
      candidates(
        '查看 src/file.ts:5、文档/说明.md 和 ./readme.txt. https://example.org/a.ts person@mail.com'
      ).map((m) => m.raw)
    ).toEqual(['src/file.ts:5', '文档/说明.md', './readme.txt'])
  })
})
