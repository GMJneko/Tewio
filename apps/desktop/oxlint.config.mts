import { defineConfig, type OxlintOverride } from 'oxlint'

const R = '@renderer'

/** 分层依赖规则（见 docs/desktop/desktop-frontend-design.md §5.2）。 */
function boundary(
  path: string,
  ...patterns: { group: string[]; message: string }[]
): OxlintOverride {
  if (path.startsWith('renderer/'))
    patterns.push({
      group: ['@renderer/app/**', '@renderer/main'],
      message: '组装入口不能被下层引用'
    })
  return {
    files: [`src/${path}/**`],
    rules: { 'no-restricted-imports': ['error', { patterns }] }
  }
}

const noFeatures = {
  group: [`${R}/features/**`],
  message: 'features 只能由 app/bootstrap 引用（§5.2）'
}
const noShell = {
  group: [`${R}/shell/**`, `!${R}/shell/contracts`],
  message: '只能依赖 shell/contracts（§5.2）'
}
const noShellAll = {
  group: [`${R}/shell/**`],
  message: '该层不能依赖 shell（§5.2）'
}
const noStores = { group: [`${R}/stores/**`], message: '该层不能依赖 stores（§5.2）' }
const noSdk = { group: [`${R}/sdk/**`], message: '该层不能依赖 sdk（§5.2）' }
const noUi = { group: [`${R}/ui/**`], message: '该层不能依赖 ui（§5.2）' }
const noReact = {
  group: ['react', 'react-dom', 'react/**', 'react-dom/**'],
  message: 'sdk/stores 不能依赖 React（§5.2）'
}
const noRenderer = {
  group: ['@renderer/**', '**/renderer/**', '**/preload/**'],
  message: 'main 不能依赖 renderer/preload（§5.2）'
}

export default defineConfig({
  ignorePatterns: ['**/dist/**', '**/out/**', '**/generated/**'],
  plugins: ['typescript', 'react', 'unicorn', 'oxc'],
  jsPlugins: ['./oxlint-style.mjs', './oxlint-boundaries.mjs'],
  categories: { correctness: 'error' },
  rules: {
    'react/rules-of-hooks': 'error',
    'react/exhaustive-deps': 'warn',
    'react/only-export-components': ['error', { allowConstantExport: true }],
    'typescript/no-explicit-any': 'error',
    'typescript/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }]
  },
  overrides: [
    {
      files: ['**/*.{ts,tsx}'],
      excludeFiles: ['**/*.test.{ts,tsx}'],
      rules: { 'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }] }
    },
    { files: ['src/renderer/src/**/*.{ts,tsx}'], rules: { 'desktop/boundaries': 'error' } },
    boundary('renderer/src/shell', noFeatures),
    boundary('renderer/src/features', noFeatures, noShell),
    boundary('renderer/src/stores', noFeatures, noShellAll, noUi, noReact),
    boundary('renderer/src/sdk', noFeatures, noShellAll, noUi, noStores, noReact),
    boundary('renderer/src/ui', noFeatures, noShellAll, noStores, noSdk),
    boundary('main', noRenderer),
    {
      files: ['src/renderer/src/**/*.{ts,tsx}'],
      excludeFiles: ['**/*.test.{ts,tsx}'],
      rules: { 'tewio/style-tokens': 'error' }
    }
  ]
})
