module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: ['coverage/'],
  rules: {
    'no-restricted-syntax': [
      'error',
      {
        selector:
          "JSXOpeningElement:matches([name.name=/(ScrollView|FlatList|SectionList|FlashList)$/], [name.property.name=/(ScrollView|FlatList|SectionList|FlashList)$/]):not(:has(JSXAttribute[name.name='keyboardShouldPersistTaps'])):not(:has(JSXSpreadAttribute))",
        message:
          'Add keyboardShouldPersistTaps="handled", or the first press with the keyboard open does nothing.',
      },
    ],
    'react-hooks/exhaustive-deps': 'error',
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['react-native/Libraries/**'],
            message:
              'Import from the public "react-native" package entry point instead of internal Libraries paths.',
          },
        ],
      },
    ],
  },
};
