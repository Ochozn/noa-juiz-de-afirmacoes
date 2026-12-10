// Substituto mínimo. Em produção este módulo escolhe os itens relevantes, limita o tamanho
// do contexto, escapa o texto do cliente e pula as frases já cobertas por regra determinística.
import type { CatalogoItem } from '../catalog/repository.ts'

export interface MensagemDoJuiz { role: 'system' | 'user'; content: string }

export function extrairCandidatas(e: {
  texto: string
  itens: readonly CatalogoItem[]
  indicesCobertosPorRegra?: ReadonlySet<number>
  sentencasCanonicas?: ReadonlySet<string>
}) {
  const todas = e.texto.split(/(?<=[.!?])\s+|\n+/).filter(Boolean)
  const candidatas = todas.filter((s, i) =>
    !e.indicesCobertosPorRegra?.has(i) && !e.sentencasCanonicas?.has(s) && !s.endsWith('?') &&
    s.split(' ').length > 3
  )
  return { candidatas, naoCandidatas: todas.filter((s) => !candidatas.includes(s)) }
}

export function montarContextoVerificacao(e: {
  itens: readonly CatalogoItem[]
  textoNoa: string
  falasCliente: readonly string[]
  regrasNegocio: readonly string[]
  fatosVerificados?: readonly string[]
  tetoChars?: number
}) {
  const familias = [...new Set(e.itens.map((i) => i.categoria))]
  const texto = [
    'FONTE 1 - CATALOGO',
    ...e.itens.map((i) => `${i.slug}: ${i.nome}. ${i.descricao}`),
    'FONTE 2 - REGRAS',
    ...e.regrasNegocio.map((r, i) => `${i + 1}. ${r}`),
  ].join('\n')
  return {
    texto,
    truncado: false,
    slugsIncluidos: e.itens.map((i) => i.slug),
    regrasIncluidas: e.regrasNegocio.length,
    fatosIncluidos: e.fatosVerificados?.length ?? 0,
    familias,
    familiasIncluidas: familias.length,
  }
}

export function montarPromptDoJuiz(p: {
  contexto: { texto: string }
  ultimaFalaCliente: string
  candidatas: readonly string[]
}): MensagemDoJuiz[] {
  return [
    { role: 'system', content: 'Decomponha em afirmações atômicas e julgue cada uma contra a fonte. Responda JSON.' },
    { role: 'user', content: `${p.contexto.texto}\n\nCLIENTE: ${p.ultimaFalaCliente}\nCONFERIR:\n${p.candidatas.join('\n')}` },
  ]
}
