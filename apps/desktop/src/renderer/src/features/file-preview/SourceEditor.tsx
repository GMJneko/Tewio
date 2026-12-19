/** 按文件名异步加载语言包。外部刷新重建撤销历史，不能把旧预览撤销回磁盘。 */
import { useLayoutEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState, Compartment, type Extension } from '@codemirror/state'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { fileName } from '@shared/inspector'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import type { EditorProps, FileTab } from './editor-types'

const cursor = new WeakMap<FileTab, { anchor: number; head: number; top: number; left: number }>()
const access = new Compartment()
const syntax = new Compartment()

function permission(enabled: boolean): Extension {
  return [
    EditorState.readOnly.of(!enabled),
    EditorView.editable.of(enabled),
    EditorView.contentAttributes.of({
      'aria-label': '文件编辑器',
      'aria-readonly': String(!enabled),
      role: 'textbox',
      'aria-multiline': 'true',
      tabindex: '0'
    })
  ]
}

function editorState(
  props: EditorProps,
  language: Extension,
  notify: (text: string) => void
): EditorState {
  return EditorState.create({
    doc: props.text,
    extensions: [
      keymap.of([
        {
          key: 'Tab',
          run(view) {
            if (view.state.readOnly) return false
            view.dispatch(view.state.replaceSelection('  '))
            return true
          }
        }
      ]),
      basicSetup,
      EditorView.lineWrapping,
      access.of(permission(props.editable)),
      syntax.of(language),
      EditorView.updateListener.of((change) => {
        if (change.docChanged && !change.state.readOnly) notify(change.state.doc.toString())
      })
    ]
  })
}

export function SourceEditor(props: EditorProps): React.JSX.Element {
  const { tab, text, editable } = props
  const host = useRef<HTMLDivElement>(null)
  const instance = useRef<EditorView | null>(null)
  const latest = useRef(props)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    latest.current = props
  })
  useLayoutEffect(() => {
    const current = latest.current
    const language = LanguageDescription.matchFilename(languages, fileName(tab.fileKey))
    const view = new EditorView({
      state: editorState(current, [], (value) => latest.current.onChange(value)),
      parent: host.current!
    })
    instance.current = view
    if (language)
      void language.load().then(
        (support) => {
          if (instance.current === view) view.dispatch({ effects: syntax.reconfigure(support) })
        },
        (err) => {
          if (instance.current === view) setError(String(err))
        }
      )
    const previous = cursor.get(tab)
    if (previous) {
      const { length } = view.state.doc
      view.dispatch({
        selection: {
          anchor: Math.min(previous.anchor, length),
          head: Math.min(previous.head, length)
        }
      })
      view.scrollDOM.scrollTo(previous.left, previous.top)
    } else if (tab.jump) {
      const line = view.state.doc.line(Math.min(view.state.doc.lines, tab.jump.line))
      view.dispatch({
        selection: { anchor: line.from, head: line.to },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' })
      })
      view.focus()
    }
    return () => {
      const { anchor, head } = view.state.selection.main
      cursor.set(tab, {
        anchor,
        head,
        top: view.scrollDOM.scrollTop,
        left: view.scrollDOM.scrollLeft
      })
      instance.current = null
      view.destroy()
    }
  }, [tab])
  useLayoutEffect(() => {
    const view = instance.current
    if (!view) return
    if (view.state.doc.toString() !== text) {
      view.setState(
        editorState(latest.current, syntax.get(view.state) ?? [], (value) =>
          latest.current.onChange(value)
        )
      )
    } else if (view.state.readOnly === editable) {
      view.dispatch({ effects: access.reconfigure(permission(editable)) })
    }
  }, [text, editable])
  return (
    <div className="tewio-source flex min-h-0 flex-1 flex-col">
      {error && <InlineNotice message={`语言加载失败 ${error}`} className="m-2" />}
      <div className="min-h-0 flex-1" ref={host} />
    </div>
  )
}
