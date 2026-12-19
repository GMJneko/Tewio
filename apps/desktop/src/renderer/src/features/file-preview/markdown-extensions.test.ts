import { MarkdownManager } from '@tiptap/markdown'
import { expect, it } from 'vitest'
import { markdownExtensions, markdownParts } from './markdown-extensions'

it('round-trips rendered document edits with front matter, formatting, tasks, tables and code', () => {
  const md = new MarkdownManager({ extensions: markdownExtensions(), markedOptions: { gfm: true } })
  const text = [
    '---',
    'title: 测试',
    '---',
    '',
    '# Title',
    '',
    '正文 **粗体** 和 *斜体*、[链接](./guide.md) 与 `代码`。',
    '',
    '- [x] 已验证',
    '- [ ] 待发布',
    '',
    '| 文件 | 状态 |',
    '| --- | --- |',
    '| 首页 | 可用 |',
    '',
    '```ts',
    'const n = 12',
    '```',
    ''
  ].join('\n')
  const { prefix, body, suffix } = markdownParts(text)
  const doc = md.parse(body)
  const heading = doc.content?.[0]?.content?.[0]
  if (!heading) throw Error('Missing heading in parsed Markdown')
  heading.text = '修改后的标题'
  const written = prefix + md.serialize(doc) + suffix
  expect(written).toMatch(/^---\ntitle: 测试\n---\n\n# 修改后的标题/)
  expect(written).toContain('**粗体**')
  expect(written).toContain('*斜体*')
  expect(written).toContain('[链接](./guide.md)')
  expect(written).toContain('- [x] 已验证')
  expect(written).toContain('- [ ] 待发布')
  expect(written).toMatch(/\|\s*首页\s*\|\s*可用\s*\|/)
  expect(written).toContain('```ts\nconst n = 12\n```\n')
})
