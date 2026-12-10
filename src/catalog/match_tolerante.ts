// Versão reduzida: só o plural simples.
export const singularizarPalavraPtBr = (p: string): string =>
  /s$/i.test(p) && p.length > 4 ? p.slice(0, -1) : p
