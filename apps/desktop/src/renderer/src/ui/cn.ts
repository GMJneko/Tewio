import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * Register custom Tailwind v4 `@theme` typography and shadow scales from `tokens.css`.
 * Without this, `tailwind-merge` treats custom `text-*` font-size utilities (`text-code`,
 * `text-body`, etc.) as text colors and strips them whenever a `text-*` color follows.
 */
const mergeClasses = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['caption', 'ui', 'nav', 'body', 'code', 'heading', 'display'] }],
      shadow: [{ shadow: ['floating', 'menu', 'composer', 'composer-focus', 'dialog', 'tab'] }]
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return mergeClasses(clsx(inputs))
}
