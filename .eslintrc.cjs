/** Root ESLint config (shared by backend and frontend). */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'prettier'],
  env: { node: true, es2022: true },
  ignorePatterns: ['node_modules', 'dist', 'coverage', 'backend/prisma/migrations', 'docs/print-templates'],
  rules: {
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    '@typescript-eslint/consistent-type-imports': 'off',
  },
  overrides: [
    {
      files: ['frontend/**/*.{ts,tsx}'],
      env: { browser: true, node: false },
      plugins: ['react-hooks'],
      extends: ['plugin:react-hooks/recommended'],
      rules: {
        // A name is read through useName() (lib/name.ts): the UI language picks Arabic or English, with a fallback.
        'no-restricted-syntax': [
          'error',
          {
            selector:
              'MemberExpression[property.name=/^(nameAr|nameEn|fullNameAr|fullNameEn|variantNameAr|variantNameEn)$/]',
            message: 'Do not read a name field directly: use `const name = useName()` from lib/name.ts.',
          },
        ],
        // Components read strings through `S` (i18n/index.ts), which follows the UI language.
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/i18n/ar', '**/i18n/en', '**/i18n/ar.ts', '**/i18n/en.ts'],
                message: 'Import { S } from the i18n index, never a single language dictionary.',
              },
            ],
          },
        ],
      },
    },
    {
      // The only places that may touch the raw name fields, and the dictionaries themselves.
      files: [
        'frontend/src/lib/name.ts',
        'frontend/src/components/name-fields.tsx',
        'frontend/src/i18n/**/*.ts',
        'frontend/**/*.test.{ts,tsx}',
      ],
      rules: { 'no-restricted-syntax': 'off', 'no-restricted-imports': 'off' },
    },
    {
      files: ['**/*.cjs', '**/*.js'],
      rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
  ],
};
