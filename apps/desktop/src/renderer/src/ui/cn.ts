import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge, validators } from 'tailwind-merge'

/**
 * Register custom Tailwind v4 `@theme` typography/shadow scales and semantic radius/concentric
 * utilities from `tokens.css` so `tailwind-merge` resolves conflicts predictably.
 */
const mergeClasses = extendTailwindMerge<'concentric-inset'>({
  extend: {
    classGroups: {
      'font-size': [
        { text: ['caption', 'label', 'ui', 'nav', 'body', 'code', 'heading', 'display'] }
      ],
      shadow: [{ shadow: ['floating', 'menu', 'composer', 'composer-focus', 'tab'] }],
      rounded: [
        { rounded: ['composer', 'dialog', 'card', 'menu', 'panel', 'control', 'chip', 'nested'] }
      ],
      p: [{ 'concentric-p': [validators.isNumber] }],
      'concentric-inset': [{ 'concentric-inset': [validators.isNumber] }]
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return mergeClasses(clsx(inputs))
}
