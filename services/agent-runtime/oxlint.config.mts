import { defineConfig } from 'oxlint'

export default defineConfig({
    ignorePatterns: ['**/dist/**', '**/out/**'],
    jsPlugins: ['./oxlint-boundaries.mjs'],
    categories: { correctness: 'error' },
    overrides: [{ files: ['src/**/*.ts'], rules: { 'runtime/boundaries': 'error' } }]
})
