// index.js is the app's entry point; App and the vitals reporter are stubbed so this checks only
// what index.js itself does to the document.
jest.mock('./App', () => function App() { return null; });
jest.mock('./reportWebVitals', () => () => {});

test('the document language is reset to English when the app starts', () => {
  // A prerendered Chinese handbook post arrives with <html lang="zh-HK">; the site around the
  // article is English, so the whole session must not keep the post's language.
  document.documentElement.lang = 'zh-HK';
  const root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);

  jest.isolateModules(() => { require('./index'); });

  expect(document.documentElement.lang).toBe('en');
});
