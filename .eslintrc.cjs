/** Root ESLint config (shared by backend and frontend). */

const PRISMA_VALUES = [
  {
    name: '@prisma/client',
    allowTypeImports: true,
    message:
      'Only `import type` here. Queries belong in a *.repository.ts, enum values are in common/enums.ts.',
  },
];
const PRISMA_SERVICE = {
  group: ['**/prisma.service'],
  message: 'Only the transaction manager uses PrismaService. Inject a repository instead.',
};

module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'prettier'],
  env: { node: true, es2022: true },
  ignorePatterns: [
    'node_modules',
    'dist',
    'coverage',
    'backend/prisma/migrations',
    'docs/print-templates',
  ],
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
            message:
              'Do not read a name field directly: use `const name = useName()` from lib/name.ts.',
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
      // Only repositories talk to the database (README, "Architecture"). `scripts/check-layers.ts` checks the calls.
      files: ['backend/src/**/*.{service,controller,guard,processor,job,provider,engine}.ts'],
      excludedFiles: ['backend/src/prisma/**'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          { paths: PRISMA_VALUES, patterns: [PRISMA_SERVICE] },
        ],
      },
    },
    {
      // A controller calls services, never a repository or a transaction.
      files: ['backend/src/**/*.controller.ts'],
      rules: {
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: PRISMA_VALUES,
            patterns: [
              PRISMA_SERVICE,
              {
                group: ['**/*.repository', '**/prisma/transaction-manager'],
                allowTypeImports: true,
                message: 'A controller calls a service; the service uses the repository.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['**/*.cjs', '**/*.js'],
      rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
  ],
};
