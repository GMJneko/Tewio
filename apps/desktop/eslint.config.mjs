import { defineConfig } from 'eslint/config'
import tseslint from '@electron-toolkit/eslint-config-ts'
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier'
import eslintPluginReact from 'eslint-plugin-react'
import eslintPluginReactHooks from 'eslint-plugin-react-hooks'
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh'

const R = '@renderer'

/** 分层依赖规则（见 docs/desktop/desktop-frontend-design.md §5.2）。 */
function restrict(patterns) {
  return ['error', { patterns }]
}

const noFeatures = { group: [`${R}/features/*`, `${R}/features/**`], message: 'features 只能由 app/bootstrap 引用（§5.2）' }
const noShell = { group: [`${R}/shell/*`, `!${R}/shell/contracts`], message: '只能依赖 shell/contracts（§5.2）' }
const noShellAll = { group: [`${R}/shell/*`, `${R}/shell/**`], message: '该层不能依赖 shell（§5.2）' }
const noStores ={ group: [`${R}/stores/*`], message: '该层不能依赖 stores（§5.2）' }
const noSdk = { group: [`${R}/sdk/*`], message: '该层不能依赖 sdk（§5.2）' }
const noUi = { group: [`${R}/ui/*`, `${R}/ui/**`], message: '该层不能依赖 ui（§5.2）' }
const noReact = { group: ['react', 'react-dom', 'react/*'], message: 'sdk/stores 不能依赖 React（§5.2）' }
const noRenderer = { group: ['@renderer/*', '**/renderer/**', '**/preload/**'], message: 'main 不能依赖 renderer/preload（§5.2）' }

/** 样式禁用：硬编码色值、像素字号、Tailwind 默认字号、非语义圆角（§4）。 */
const styleSelectors = [
  {
    selector: 'Literal[value=/(^|\\s)[a-z:-]*\\[#[0-9a-fA-F]{3,8}\\]/]',
    message: '禁止在 className 中写死色值，使用语义 Token（§4.2）'
  },
  {
    selector: 'Literal[value=/(^|\\s)text-\\[[0-9.]+px\\]/]',
    message: '禁止任意像素字号，使用 text-caption/ui/body/code/heading/display（§4.1）'
  },
  {
    selector: 'Literal[value=/(^|\\s)text-(xs|sm|base|lg|xl)(\\s|$)/]',
    message: '禁止 Tailwind 默认字号，使用语义字号（§4.1）'
  },
  {
    selector: 'Literal[value=/(^|\\s)(?:[a-z0-9-]+:)*rounded-\\[/]',
    message:
      '禁止任意像素圆角，使用语义圆角（rounded-composer/dialog/card/menu/panel/control/chip/nested/full）（§4.3）'
  },
  {
    selector:
      'Literal[value=/(^|\\s)(?:[a-z0-9-]+:)*rounded(?:-(?:xs|sm|md|lg|xl|2xl|3xl|4xl))?(\\s|$)/]',
    message:
      '禁止 Tailwind 默认圆角，使用语义圆角（rounded-composer/dialog/card/menu/panel/control/chip/nested/full）（§4.3）'
  }
]

export default defineConfig(
  { ignores: ['**/node_modules', '**/dist', '**/out', '**/generated/**'] },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  { settings: { react: { version: 'detect' } } },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }]
    }
  },

  // ---- 分层边界 ----
  { files: ['src/renderer/src/shell/**'], rules: { 'no-restricted-imports': restrict([noFeatures]) } },
  { files: ['src/renderer/src/features/**'], rules: { 'no-restricted-imports': restrict([noFeatures, noShell]) } },
  { files: ['src/renderer/src/stores/**'], rules: { 'no-restricted-imports': restrict([noFeatures, noShellAll, noUi, noReact]) } },
  { files: ['src/renderer/src/sdk/**'], rules: { 'no-restricted-imports': restrict([noFeatures, noShell, noUi, noStores, noReact]) } },
  { files: ['src/renderer/src/ui/**'], rules: { 'no-restricted-imports': restrict([noFeatures, noShell, noStores, noSdk]) } },
  { files: ['src/main/**'], rules: { 'no-restricted-imports': restrict([noRenderer]) } },
  // app/ 是组装根，可依赖全部层。
  // TODO(整改#7)：App.tsx 改用 overlayRegistry 后删除这条豁免。
  { files: ['src/renderer/src/app/**'], rules: { 'no-restricted-imports': 'off' } },

  // ---- 样式 Token ----
  {
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...styleSelectors] }
  },

  // 测试文件允许超长
  { files: ['**/*.test.{ts,tsx}'], rules: { 'max-lines': 'off' } },

  eslintConfigPrettier
)
