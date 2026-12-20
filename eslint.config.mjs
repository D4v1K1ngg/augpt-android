import globals from 'globals';

export default [
  { ignores: ['www/**', 'android/**', 'node_modules/**'] },
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } },
    rules: {
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-redeclare': 'error',
      'no-unreachable': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
    },
  },
  // cópia do AuGPT desktop (CommonJS; o esbuild converte)
  { files: ['src/fala/fonemas-pt-br.js'], languageOptions: { sourceType: 'commonjs' } },
  {
    files: ['testes/**/*.mjs', '*.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
  },
];
