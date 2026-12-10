/**
 * Conferência determinística da evidência: um juiz LLM pode aprovar citando algo que inventou.
 * Prova que a evidência EXISTE na fonte; se ela sustenta a afirmação continua sendo julgamento.
 */
import { normalize } from '../catalog/repository.ts'
import { singularizarPalavraPtBr } from '../catalog/match_tolerante.ts'
import type { AfirmacaoJulgada } from './juiz_afirmacoes_parser.ts'

/** O que o juiz recebeu: os itens citados, quantas regras e fatos verificados, as famílias e o texto inteiro da fonte. */
export interface ContextoDeEvidencia {
  readonly slugs: readonly string[]
  readonly regras: number
  readonly fatos: number
  /** categorias do catálogo no contexto (como o contexto as escreve: minúsculas, "_" como espaço). */
  readonly familias: readonly string[]
  readonly texto: string
}

/** Tamanho mínimo de um trecho da fonte para valer como evidência (uma palavra solta, como "preco", não prova nada). */
const MIN_CHARS_DO_TRECHO = 8

/** Linha de cabeçalho de seção do contexto (`montarContextoVerificacao`): não é conteúdo da fonte. */
const CABECALHO_DE_SECAO_RE = /^(?:FONTE \d|JA VERIFICADO)/

const REFERENCIA_RE = /(catalogo|regra|ja_verificado|familias)\s*:\s*([^\s,;]+)/gi

const forma = (s: string): string => normalize(s).split(' ').map(singularizarPalavraPtBr).join(' ')

/** "regra:2" -> 2; "regra:2." -> 2; "regra:x" -> NaN. */
const numeroDe = (v: string): number => (/^\d+/.test(v) ? Number(/^\d+/.exec(v)?.[0]) : Number.NaN)

export function evidenciaConfere(a: AfirmacaoJulgada, ctx: ContextoDeEvidencia): boolean {
  if (a.veredito !== 'suportada') return true
  const ev = a.evidencia.trim()
  if (ev === '') return false
  if (a.tipo === 'outro' && ev.toLowerCase() === 'sem_fato') return true
  const familias = new Set(ctx.familias.map(forma))
  for (const m of ev.matchAll(REFERENCIA_RE)) {
    const tipo = m[1].toLowerCase()
    const valor = m[2].replace(/[.,;:)]+$/, '')
    if (tipo === 'catalogo' && ctx.slugs.includes(valor.split('.')[0].toLowerCase())) return true
    if (tipo === 'regra' && numeroDe(valor) >= 1 && numeroDe(valor) <= ctx.regras) return true
    if (tipo === 'ja_verificado' && numeroDe(valor) >= 1 && numeroDe(valor) <= ctx.fatos) return true
    if (tipo === 'familias' && familias.has(forma(valor.replace(/[-_]/g, ' ')))) return true
  }
  const trecho = normalize(ev.replace(/^["'“”]+|["'“”]+$/g, ''))
  if (trecho.length < MIN_CHARS_DO_TRECHO || !trecho.includes(' ')) return false
  const corpo = ctx.texto.split('\n').filter((l) => !CABECALHO_DE_SECAO_RE.test(l)).join('\n')
  return ` ${normalize(corpo)} `.includes(` ${trecho} `)
}
