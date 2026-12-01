import hljs from 'highlight.js/lib/core';
import 'highlight.js/styles/github-dark.css';

const grammars = {
  apache: () => import('highlight.js/lib/languages/apache'),
  bash: () => import('highlight.js/lib/languages/bash'),
  c: () => import('highlight.js/lib/languages/c'),
  clojure: () => import('highlight.js/lib/languages/clojure'),
  cmake: () => import('highlight.js/lib/languages/cmake'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  css: () => import('highlight.js/lib/languages/css'),
  dart: () => import('highlight.js/lib/languages/dart'),
  diff: () => import('highlight.js/lib/languages/diff'),
  dns: () => import('highlight.js/lib/languages/dns'),
  dockerfile: () => import('highlight.js/lib/languages/dockerfile'),
  dos: () => import('highlight.js/lib/languages/dos'),
  elixir: () => import('highlight.js/lib/languages/elixir'),
  erlang: () => import('highlight.js/lib/languages/erlang'),
  go: () => import('highlight.js/lib/languages/go'),
  gradle: () => import('highlight.js/lib/languages/gradle'),
  graphql: () => import('highlight.js/lib/languages/graphql'),
  groovy: () => import('highlight.js/lib/languages/groovy'),
  haskell: () => import('highlight.js/lib/languages/haskell'),
  http: () => import('highlight.js/lib/languages/http'),
  ini: () => import('highlight.js/lib/languages/ini'),
  java: () => import('highlight.js/lib/languages/java'),
  javascript: () => import('highlight.js/lib/languages/javascript'),
  json: () => import('highlight.js/lib/languages/json'),
  kotlin: () => import('highlight.js/lib/languages/kotlin'),
  latex: () => import('highlight.js/lib/languages/latex'),
  less: () => import('highlight.js/lib/languages/less'),
  lua: () => import('highlight.js/lib/languages/lua'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  markdown: () => import('highlight.js/lib/languages/markdown'),
  matlab: () => import('highlight.js/lib/languages/matlab'),
  nginx: () => import('highlight.js/lib/languages/nginx'),
  objectivec: () => import('highlight.js/lib/languages/objectivec'),
  ocaml: () => import('highlight.js/lib/languages/ocaml'),
  perl: () => import('highlight.js/lib/languages/perl'),
  pgsql: () => import('highlight.js/lib/languages/pgsql'),
  php: () => import('highlight.js/lib/languages/php'),
  plaintext: () => import('highlight.js/lib/languages/plaintext'),
  powershell: () => import('highlight.js/lib/languages/powershell'),
  properties: () => import('highlight.js/lib/languages/properties'),
  protobuf: () => import('highlight.js/lib/languages/protobuf'),
  python: () => import('highlight.js/lib/languages/python'),
  r: () => import('highlight.js/lib/languages/r'),
  ruby: () => import('highlight.js/lib/languages/ruby'),
  rust: () => import('highlight.js/lib/languages/rust'),
  scala: () => import('highlight.js/lib/languages/scala'),
  scss: () => import('highlight.js/lib/languages/scss'),
  shell: () => import('highlight.js/lib/languages/shell'),
  sql: () => import('highlight.js/lib/languages/sql'),
  swift: () => import('highlight.js/lib/languages/swift'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  vbnet: () => import('highlight.js/lib/languages/vbnet'),
  vim: () => import('highlight.js/lib/languages/vim'),
  wasm: () => import('highlight.js/lib/languages/wasm'),
  xml: () => import('highlight.js/lib/languages/xml'),
  yaml: () => import('highlight.js/lib/languages/yaml')
};

const aliases = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', py: 'python',
  html: 'xml', htm: 'xml', vue: 'xml', svelte: 'xml', astro: 'xml',
  yml: 'yaml', sh: 'bash', zsh: 'bash',
  bat: 'dos', cmd: 'dos', ps1: 'powershell',
  h: 'c', hpp: 'cpp', 'c++': 'cpp',
  cs: 'csharp', 'c#': 'csharp',
  kt: 'kotlin', rs: 'rust', zig: 'rust', rb: 'ruby',
  toml: 'ini', tf: 'ini', hcl: 'ini', conf: 'ini', cfg: 'ini', env: 'ini', editorconfig: 'ini',
  jsonl: 'json', ndjson: 'json',
  gql: 'graphql', proto: 'protobuf',
  md: 'markdown', mkd: 'markdown', mdown: 'markdown',
  tex: 'latex', txt: 'plaintext', log: 'plaintext', nix: 'plaintext',
  gitignore: 'plaintext', gitattributes: 'plaintext', dockerignore: 'plaintext', npmrc: 'ini',
  license: 'plaintext', readme: 'markdown',
  shell: 'bash', patch: 'diff'
};

export async function loadCodeLanguage(extension) {
  const key = (extension || '').toLowerCase();
  const language = aliases[key] || key;
  if (!language) return null;
  if (!hljs.getLanguage(language)) {
    const load = grammars[language];
    if (!load) return null;
    const mod = await load();
    hljs.registerLanguage(language, mod.default || mod);
  }
  return language;
}

export { hljs };
