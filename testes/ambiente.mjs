// O mínimo de navegador para importar os módulos do app no Node (sem tela e sem o plugin nativo).
const guardado = new Map();
globalThis.localStorage = {
  getItem: (k) => (guardado.has(k) ? guardado.get(k) : null),
  setItem: (k, v) => guardado.set(k, String(v)),
  removeItem: (k) => guardado.delete(k),
  clear: () => guardado.clear(),
};
const elemento = () => new Proxy(function () {}, {
  get: (_, p) => (p === 'style' || p === 'dataset' || p === 'classList' ? elemento() : p === Symbol.toPrimitive ? () => '' : elemento()),
  apply: () => elemento(),
  set: () => true,
});
globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: elemento, addEventListener() {}, documentElement: elemento(), body: elemento() };
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
