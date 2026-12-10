/**
 * Juiz de AFIRMAÇÕES ATÔMICAS em cascata: o último degrau da verificação, nunca a única barreira.
 *
 *  (a) frase já coberta por regra determinística ou escrita pelo código não vai ao juiz;
 *  (a2) "suportada" só vale se a evidência citada existir na fonte; senão vira "sem_base";
 *  (b) "contradita", ou "sem_base" em tipo de alto risco, pede escalada, e escalar exige a
 *      segunda opinião de OUTRO modelo;
 *  (c) lacuna de tipo leve só é registrada;
 *  (d) juiz fora do ar: falha aberta (registra) ou fechada (escala), conforme o modo.
 *
 * Puro, exceto pela chamada ao modelo e pelo relógio, ambos injetados.
 */
import type { CatalogoItem } from '../catalog/repository.ts'
import { extrairCandidatas, montarContextoVerificacao, montarPromptDoJuiz, type MensagemDoJuiz } from './juiz_afirmacoes_contexto.ts'
import { type ContextoDeEvidencia, evidenciaConfere } from './juiz_afirmacoes_evidencia.ts'
import { modoFalhaFechada, modoPodeAlterarOTexto, modoRodaOJuiz, type ModoJuizAfirmacoes } from './juiz_afirmacoes_flag.ts'
import { repeteFatoDoTurno } from './juiz_afirmacoes_repete_fato.ts'
import { parsearRespostaDoJuiz, TIPOS_DE_ALTO_RISCO, type AfirmacaoJulgada, type MotivoParseInvalido, type TipoAfirmacao } from './juiz_afirmacoes_parser.ts'

/** Orçamento total do juiz. */
export const TIMEOUT_JUIZ_MS_PADRAO = 8000
export const TIMEOUT_JUIZ_MS_TETO = 8000
/** Orçamento total de 8 s, com limite por tentativa que sempre deixa um piso para os modelos que faltam. */
export const TIMEOUT_1A_TENTATIVA_JUIZ_MS = 5000
/** Tempo reservado a cada modelo que ainda falta depois do da vez. */
export const PISO_RESERVA_JUIZ_MS = 2000
/**
 * Limite (ms) da PRÓXIMA tentativa. `restante` = o que sobra do orçamento total; `modelosRestantes` = modelos que faltam INCLUINDO o da vez; `primeira` = é a 1ª tentativa do juiz.
 * O último modelo recebe tudo o que resta. Os demais recebem `restante - piso x (modelos que sobram)` (nunca mais que metade do restante reservada, para orçamentos curtos), e a 1ª ainda
 * respeita `TIMEOUT_1A_TENTATIVA_JUIZ_MS`. Pura.
 */
export function limiteDaTentativaJuizMs(restante: number, modelosRestantes: number, primeira: boolean): number {
  if (!(restante > 0)) return 0
  const k = Math.max(1, Math.floor(modelosRestantes))
  if (k <= 1) return restante
  const reservado = Math.min(PISO_RESERVA_JUIZ_MS * (k - 1), Math.floor((restante * (k - 1)) / k))
  const limite = restante - reservado
  return Math.max(1, primeira ? Math.min(limite, TIMEOUT_1A_TENTATIVA_JUIZ_MS) : limite)
}
/** Orçamento mínimo para ligar `on`: a segunda opinião soma uma chamada de outro modelo. */
export const ORCAMENTO_MINIMO_PARA_ON_MS = 3000
/** Orçamento efetivo do juiz, ajustável por `NOAA_JUIZ_TIMEOUT_MS` para calibrar a latência. */
export function orcamentoDoJuizMs(): { padrao: number; teto: number } {
  let bruto: string | undefined
  try { bruto = Deno.env.get('NOAA_JUIZ_TIMEOUT_MS') } catch { bruto = undefined }
  const n = Number(bruto)
  const v = Number.isFinite(n) && n >= 100 && n <= 30000 ? Math.floor(n) : null
  return v === null ? { padrao: TIMEOUT_JUIZ_MS_PADRAO, teto: TIMEOUT_JUIZ_MS_TETO } : { padrao: v, teto: v }
}

// ── cascata ─────────────────────────────────────────────────────────────────────────────────────────────────

export type VereditoDoJuiz = 'ok' | 'registrar' | 'escalar'

export interface GatilhoDoVeredito {
  /** 'b' = escala (contradita, ou sem_base de alto risco); 'c' = só registra (sem_base de tipo leve). */
  readonly ramo: 'b' | 'c'
  readonly texto: string
  readonly tipo: TipoAfirmacao
  readonly veredito: 'contradita' | 'sem_base'
  readonly evidencia: string
  readonly repeteFato?: true
}

export interface DecisaoDaCascata {
  readonly veredito: VereditoDoJuiz
  readonly gatilhos: readonly GatilhoDoVeredito[]
}

/** `sem_base` que o juiz justificou com "nenhum campo cobre" (inclui a `suportada` cuja evidência não conferiu: o juiz achou que tinha fonte, o código não achou). */
const EVIDENCIA_SEM_CAMPO_RE = /^(?:evidencia_nao_confere:\s*)?nenhum campo cobre/i

/** Ramos (b) e (c) da cascata, sobre as afirmações que o parser aceitou. */
export function decidirCascata(afirmacoes: readonly AfirmacaoJulgada[], repeteFato?: (texto: string) => boolean): DecisaoDaCascata {
  const gatilhos: GatilhoDoVeredito[] = []
  for (const a of afirmacoes) {
    if (a.veredito === 'suportada') continue
    const soRepeteFato = a.veredito === 'sem_base' && EVIDENCIA_SEM_CAMPO_RE.test(a.evidencia.trim()) && repeteFato?.(a.texto) === true
    const escala = !soRepeteFato && (a.veredito === 'contradita' || TIPOS_DE_ALTO_RISCO.has(a.tipo))
    gatilhos.push({ ramo: escala ? 'b' : 'c', texto: a.texto, tipo: a.tipo, veredito: a.veredito, evidencia: a.evidencia, ...(soRepeteFato ? { repeteFato: true } : {}) })
  }
  if (gatilhos.some((g) => g.ramo === 'b')) return { veredito: 'escalar', gatilhos }
  if (gatilhos.length > 0) return { veredito: 'registrar', gatilhos }
  return { veredito: 'ok', gatilhos }
}

// ── chamada injetada ────────────────────────────────────────────────────────────────────────────────────────

export interface RespostaDaChamadaDoJuiz {
  readonly content: string
  readonly custoUsd?: number
  readonly tokensEntrada?: number
  readonly tokensSaida?: number
}

export type ChamadaDoJuiz = (p: { readonly modelo: string; readonly mensagens: readonly MensagemDoJuiz[]; readonly timeoutMs: number }) => Promise<RespostaDaChamadaDoJuiz>

/** `lista_vazia_com_candidatas`: o juiz respondeu `{"afirmacoes":[]}` embora houvesse trechos candidatos (heurística de fato): resposta que não prova nada, tratada como inválida. */
export type ResultadoDaTentativa = 'ok' | MotivoParseInvalido | 'lista_vazia_com_candidatas' | 'timeout' | 'erro_chamada'

export interface TentativaDoJuiz {
  readonly modelo: string
  readonly resultado: ResultadoDaTentativa
  readonly ms: number
  readonly detalhe: string | null
}

export type CausaDaFalhaDoJuiz = 'timeout' | 'resposta_invalida' | 'erro_chamada' | 'sem_modelo' | 'erro_inesperado'

export interface FalhaDoJuiz {
  readonly causa: CausaDaFalhaDoJuiz
  readonly detalhe: string
}

export type MotivoDeNaoExecutar = 'modo_off' | 'sem_candidatas'

/**
 * A SEGUNDA opinião (outro modelo) sobre um gatilho que quer escalar. `concordou` = também quer escalar em algum dos mesmos tipos; `discordou` = não quer (ou quer em outro tipo);
 * `falhou` = o 2º modelo não respondeu (tempo, erro, resposta inválida); `indisponivel` = não há outro modelo depois do que julgou.
 */
export interface SegundaOpiniaoDoJuiz {
  readonly resultado: 'concordou' | 'discordou' | 'falhou' | 'indisponivel'
  readonly modelo: string | null
  readonly veredito: VereditoDoJuiz | null
}

export type AcaoDoJuiz = 'nenhuma' | 'handoff_sem_base'

export interface ResultadoJuizAfirmacoes {
  readonly modo: ModoJuizAfirmacoes
  readonly executou: boolean
  readonly motivoNaoExecutou: MotivoDeNaoExecutar | null
  readonly veredito: VereditoDoJuiz
  /** O que o turno deve fazer. `nenhuma` sempre em `off` e `medir`. */
  readonly acao: AcaoDoJuiz
  /** `true` quando `escalar` veio da FALHA do juiz em `on_estrito` (e não de uma afirmação sem base). */
  readonly escalouPorFalha: boolean
  readonly candidatas: number
  readonly cobertas: number
  readonly afirmacoes: readonly AfirmacaoJulgada[]
  readonly gatilhos: readonly GatilhoDoVeredito[]
  readonly falha: FalhaDoJuiz | null
  readonly modeloUsado: string | null
  readonly tentativas: readonly TentativaDoJuiz[]
  readonly latenciaMs: number
  /** soma do `cost_usd` reportado pelas chamadas; `null` quando nenhuma chamada reportou. */
  readonly custoUsd: number | null
  readonly custoEstimadoUsd: number | null
  readonly contextoChars: number
  readonly contextoTruncado: boolean
  readonly slugsNoContexto: readonly string[]
  /** `suportada` cuja evidência NÃO está no contexto (viraram `sem_base`). */
  readonly evidenciasNaoConferem: number
  /** famílias do cardápio na FONTE 3 do contexto. */
  readonly familiasNoContexto: number
  /** `null` = a 1ª opinião não quis escalar (a 2ª só existe quando há o que confirmar). */
  readonly segundaOpiniao: SegundaOpiniaoDoJuiz | null
}

export interface PrecoPorMilhaoDeTokens {
  readonly entrada: number
  readonly saida: number
}

export interface EntradaJuizAfirmacoes {
  readonly modo: ModoJuizAfirmacoes
  /** o texto final que iria à cliente (as mensagens juntas, uma por linha). */
  readonly texto: string
  /**
   * O MESMO texto com os marcadores no lugar do que o código escreveu (`mascararFaixasDoCodigo`). As candidatas saem DAQUI (sentença com marcador não é julgada); o contexto
   * continua lendo `texto`. Ausente = `texto` (sem marcadores no turno).
   */
  readonly textoParaCandidatas?: string
  readonly itens: readonly CatalogoItem[]
  /** falas da cliente; a última é a do turno. */
  readonly falasCliente: readonly string[]
  readonly regrasNegocio: readonly string[]
  readonly fatosVerificados?: readonly string[]
  readonly indicesCobertosPorRegra?: ReadonlySet<number>
  readonly sentencasCanonicas?: ReadonlySet<string>
  /** modelo principal primeiro, reservas depois. Lista vazia => falha `sem_modelo`. */
  readonly modelos: readonly string[]
  readonly chamar: ChamadaDoJuiz
  readonly timeoutMs?: number
  readonly tetoCharsContexto?: number
  readonly agoraMs?: () => number
  /** preço por 1M de tokens por modelo, só para o custo ESTIMADO no trace. */
  readonly precoDoModelo?: (modelo: string) => PrecoPorMilhaoDeTokens | null
}

const SEM_EXECUCAO = (modo: ModoJuizAfirmacoes, motivo: MotivoDeNaoExecutar, extra: Partial<ResultadoJuizAfirmacoes> = {}): ResultadoJuizAfirmacoes => ({
  modo, executou: false, motivoNaoExecutou: motivo, veredito: 'ok', acao: 'nenhuma', escalouPorFalha: false, candidatas: 0, cobertas: 0, afirmacoes: [], gatilhos: [], falha: null,
  modeloUsado: null, tentativas: [], latenciaMs: 0, custoUsd: null, custoEstimadoUsd: null, contextoChars: 0, contextoTruncado: false, slugsNoContexto: [],
  evidenciasNaoConferem: 0, familiasNoContexto: 0, segundaOpiniao: null, ...extra,
})

/** ~3,2 caracteres por token em pt-BR com JSON/catálogo: estimativa grosseira e conservadora para o teto de gasto. */
export const CHARS_POR_TOKEN_ESTIMADO = 3.2
export const TOKENS_SAIDA_ESPERADOS = 250

export function estimarTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / CHARS_POR_TOKEN_ESTIMADO)
}

export function estimarCustoChamadaUsd(charsEntrada: number, preco: PrecoPorMilhaoDeTokens, tokensSaida: number = TOKENS_SAIDA_ESPERADOS): number {
  return (estimarTokens(charsEntrada) * preco.entrada + tokensSaida * preco.saida) / 1_000_000
}

const detalheDe = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 160)

export class TempoEsgotado extends Error {}

/** `Promise.race` com relógio; o timer é sempre limpo (nada pendurado no isolate). */
export async function comTempo<T>(p: Promise<T>, ms: number): Promise<T> {
  let id: ReturnType<typeof setTimeout> | undefined
  const limite = new Promise<never>((_, rej) => { id = setTimeout(() => rej(new TempoEsgotado('timeout')), Math.max(1, ms)) })
  try {
    return await Promise.race([p, limite])
  } finally {
    if (id !== undefined) clearTimeout(id)
  }
}

/**
 * Roda a cascata para o texto final do turno. NUNCA lança: toda falha vira `falha` + veredito `registrar` (fail-open) ou `escalar` (fail-closed, só `on_estrito`).
 * `off` e texto sem candidata devolvem sem chamar o modelo.
 */
export async function julgarAfirmacoes(e: EntradaJuizAfirmacoes): Promise<ResultadoJuizAfirmacoes> {
  if (!modoRodaOJuiz(e.modo)) return SEM_EXECUCAO(e.modo, 'modo_off')
  const agora = e.agoraMs ?? (() => Date.now())
  const inicio = agora()
  try {
    const { candidatas, naoCandidatas } = extrairCandidatas({ texto: e.textoParaCandidatas ?? e.texto, itens: e.itens, indicesCobertosPorRegra: e.indicesCobertosPorRegra, sentencasCanonicas: e.sentencasCanonicas })
    if (candidatas.length === 0) return SEM_EXECUCAO(e.modo, 'sem_candidatas', { cobertas: naoCandidatas.length })
    const ultimaFala = e.falasCliente.length > 0 ? e.falasCliente[e.falasCliente.length - 1] : ''
    const contexto = montarContextoVerificacao({ itens: e.itens, textoNoa: e.texto, falasCliente: e.falasCliente, regrasNegocio: e.regrasNegocio, fatosVerificados: e.fatosVerificados, tetoChars: e.tetoCharsContexto })
    const mensagens = montarPromptDoJuiz({ contexto, ultimaFalaCliente: ultimaFala, candidatas })
    const charsEntrada = mensagens.reduce((s, m) => s + m.content.length, 0)
    const lim = orcamentoDoJuizMs()
    const orcamento = Math.min(Math.max(1, e.timeoutMs ?? lim.padrao), lim.teto)

    const ctxEvidencia: ContextoDeEvidencia = { slugs: contexto.slugsIncluidos, regras: contexto.regrasIncluidas, fatos: contexto.fatosIncluidos, familias: contexto.familias, texto: contexto.texto }
    const tentativas: TentativaDoJuiz[] = []
    let custo: number | null = null
    let custoEstimado = 0
    let temPrecoEstimado = false
    let esgotou = false
    let evidenciasNaoConferem = 0

    /** Uma chamada a UM modelo, dentro do orçamento que sobra. `null` = não serviu (a tentativa já está registrada). `suportada` sem evidência no contexto vira `sem_base`. */
    const consultar = async (modelo: string): Promise<readonly AfirmacaoJulgada[] | null> => {
      const restante = orcamento - (agora() - inicio)
      if (restante <= 0) { esgotou = true; return null }
      const limite = limiteDaTentativaJuizMs(restante, e.modelos.length - e.modelos.indexOf(modelo), e.modelos.indexOf(modelo) === 0 && tentativas.length === 0)
      const t0 = agora()
      const preco = e.precoDoModelo?.(modelo) ?? null
      if (preco) { custoEstimado += estimarCustoChamadaUsd(charsEntrada, preco); temPrecoEstimado = true }
      try {
        const resp = await comTempo(e.chamar({ modelo, mensagens, timeoutMs: limite }), limite)
        if (typeof resp.custoUsd === 'number' && Number.isFinite(resp.custoUsd)) custo = (custo ?? 0) + resp.custoUsd
        const parse = parsearRespostaDoJuiz(resp.content)
        if (parse.ok && parse.afirmacoes.length === 0) {
          // candidatas > 0 aqui (sem candidata o modelo nem é chamado): "nenhuma afirmação" é o jeito mais fácil de um juiz distraído ou injetado deixar tudo passar.
          tentativas.push({ modelo, resultado: 'lista_vazia_com_candidatas', ms: agora() - t0, detalhe: `${candidatas.length} trecho(s) candidato(s) e lista vazia` })
          return null
        }
        if (!parse.ok) {
          tentativas.push({ modelo, resultado: parse.motivo, ms: agora() - t0, detalhe: parse.detalhe })
          return null
        }
        tentativas.push({ modelo, resultado: 'ok', ms: agora() - t0, detalhe: parse.ignoradas > 0 ? `${parse.ignoradas} afirmacoes alem do teto ignoradas` : null })
        return parse.afirmacoes.map((a) => {
          if (evidenciaConfere(a, ctxEvidencia)) return a
          evidenciasNaoConferem++
          return { ...a, veredito: 'sem_base' as const, evidencia: `evidencia_nao_confere: ${a.evidencia}`.slice(0, 300) }
        })
      } catch (err) {
        if (err instanceof TempoEsgotado) { tentativas.push({ modelo, resultado: 'timeout', ms: agora() - t0, detalhe: null }); return null }
        tentativas.push({ modelo, resultado: 'erro_chamada', ms: agora() - t0, detalhe: detalheDe(err) })
        return null
      }
    }

    let afirmacoes: readonly AfirmacaoJulgada[] | null = null
    let modeloUsado: string | null = null
    let indiceUsado = -1
    for (let i = 0; i < e.modelos.length; i++) {
      const r = await consultar(e.modelos[i])
      if (r !== null) { afirmacoes = r; modeloUsado = e.modelos[i]; indiceUsado = i; break }
      if (esgotou) break
    }

    const comuns = (): Omit<ResultadoJuizAfirmacoes, 'veredito' | 'acao' | 'escalouPorFalha' | 'afirmacoes' | 'gatilhos' | 'falha' | 'segundaOpiniao'> => ({
      modo: e.modo, executou: true, motivoNaoExecutou: null, candidatas: candidatas.length, cobertas: naoCandidatas.length, modeloUsado, tentativas,
      latenciaMs: agora() - inicio, custoUsd: custo, custoEstimadoUsd: temPrecoEstimado ? custoEstimado : null,
      contextoChars: contexto.texto.length, contextoTruncado: contexto.truncado, slugsNoContexto: contexto.slugsIncluidos,
      evidenciasNaoConferem, familiasNoContexto: contexto.familiasIncluidas,
    })

    if (afirmacoes === null) {
      const causa: CausaDaFalhaDoJuiz = e.modelos.length === 0 ? 'sem_modelo' : esgotou || tentativas.some((t) => t.resultado === 'timeout') ? 'timeout' : tentativas.every((t) => t.resultado === 'erro_chamada') ? 'erro_chamada' : 'resposta_invalida'
      const falha: FalhaDoJuiz = { causa, detalhe: tentativas.map((t) => `${t.modelo}:${t.resultado}`).join(', ') || 'nenhum modelo configurado' }
      const fechada = modoFalhaFechada(e.modo)
      // (d) FAIL-OPEN: a falha do juiz nunca derruba o turno. Só `on_estrito` escala por falha.
      return { ...comuns(), veredito: fechada ? 'escalar' : 'registrar', acao: fechada ? 'handoff_sem_base' : 'nenhuma', escalouPorFalha: fechada, afirmacoes: [], gatilhos: [], falha, segundaOpiniao: null }
    }

    const repeteFato = (e.fatosVerificados?.length ?? 0) > 0 ? (t: string) => repeteFatoDoTurno(t, e.fatosVerificados ?? []) : undefined
    let decisao = decidirCascata(afirmacoes, repeteFato)
    let segunda: SegundaOpiniaoDoJuiz | null = null
    if (decisao.veredito === 'escalar') {
      // (b) o 1º juiz QUER escalar: só escala com a SEGUNDA opinião de outro modelo (o próximo da lista). Nunca juiz único.
      const tiposDoGatilho = new Set(decisao.gatilhos.filter((g) => g.ramo === 'b').map((g) => g.tipo))
      segunda = { resultado: 'indisponivel', modelo: null, veredito: null }
      for (let i = indiceUsado + 1; i < e.modelos.length; i++) {
        const outra = await consultar(e.modelos[i])
        if (outra === null) {
          segunda = { resultado: 'falhou', modelo: e.modelos[i], veredito: null }
          if (esgotou) break
          continue
        }
        const d2 = decidirCascata(outra, repeteFato)
        const concorda = d2.veredito === 'escalar' && d2.gatilhos.some((g) => g.ramo === 'b' && tiposDoGatilho.has(g.tipo))
        segunda = { resultado: concorda ? 'concordou' : 'discordou', modelo: e.modelos[i], veredito: d2.veredito }
        break
      }
      if (segunda.resultado === 'discordou' || (segunda.resultado !== 'concordou' && !modoFalhaFechada(e.modo))) {
        // sem confirmação: o gatilho fica REGISTRADO (ramo c), mas não escala.
        decisao = { veredito: 'registrar', gatilhos: decisao.gatilhos.map((g) => ({ ...g, ramo: 'c' as const })) }
      }
    }
    const acao: AcaoDoJuiz = decisao.veredito === 'escalar' && modoPodeAlterarOTexto(e.modo) ? 'handoff_sem_base' : 'nenhuma'
    return { ...comuns(), veredito: decisao.veredito, acao, escalouPorFalha: false, afirmacoes, gatilhos: decisao.gatilhos, falha: null, segundaOpiniao: segunda }
  } catch (err) {
    const fechada = modoFalhaFechada(e.modo)
    return SEM_EXECUCAO(e.modo, 'sem_candidatas', {
      executou: true, motivoNaoExecutou: null, veredito: fechada ? 'escalar' : 'registrar', acao: fechada ? 'handoff_sem_base' : 'nenhuma', escalouPorFalha: fechada,
      falha: { causa: 'erro_inesperado', detalhe: detalheDe(err) }, latenciaMs: agora() - inicio,
    })
  }
}

// ── saídas para o turno ─────────────────────────────────────────────────────────────────────────────────────

/** Resumo do handoff quando `acao === 'handoff_sem_base'` (campo `resumo` do `handoffReq`, motivo `other`). Sem dado pessoal: só o que a Noa afirmou. */
export function resumoDoHandoffDoJuiz(r: ResultadoJuizAfirmacoes): string {
  if (r.escalouPorFalha) return 'O verificador de afirmacoes da resposta da Noa nao respondeu a tempo; sem conferencia, a equipe retoma o atendimento.'
  const g = r.gatilhos.filter((x) => x.ramo === 'b').slice(0, 3).map((x) => `${x.tipo}/${x.veredito}: "${x.texto.slice(0, 100)}"`)
  return `A resposta da Noa afirmou algo sem base ou contra o catalogo e as regras (${g.join('; ')}); a equipe confirma com a cliente.`
}

const corta = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}...` : s)

/** Objeto compacto e serializável para `decision_trace.juiz_afirmacoes`. Em `off` o chamador não grava nada. */
export function resumoDoJuizParaTrace(r: ResultadoJuizAfirmacoes): Record<string, unknown> {
  return {
    modo: r.modo,
    executou: r.executou,
    motivo_nao_executou: r.motivoNaoExecutou,
    veredito: r.veredito,
    acao: r.acao,
    escalou_por_falha: r.escalouPorFalha,
    candidatas: r.candidatas,
    cobertas: r.cobertas,
    n_afirmacoes: r.afirmacoes.length,
    por_veredito: {
      suportada: r.afirmacoes.filter((a) => a.veredito === 'suportada').length,
      contradita: r.afirmacoes.filter((a) => a.veredito === 'contradita').length,
      sem_base: r.afirmacoes.filter((a) => a.veredito === 'sem_base').length,
    },
    gatilhos: r.gatilhos.slice(0, 5).map((g) => ({ ramo: g.ramo, tipo: g.tipo, veredito: g.veredito, texto: corta(g.texto, 120), evidencia: corta(g.evidencia, 120), ...(g.repeteFato ? { repete_fato_do_turno: true } : {}) })),
    falha: r.falha,
    modelo: r.modeloUsado,
    tentativas: r.tentativas.map((t) => ({ modelo: t.modelo, resultado: t.resultado, ms: t.ms })),
    latencia_ms: r.latenciaMs,
    custo_usd: r.custoUsd,
    custo_estimado_usd: r.custoEstimadoUsd,
    contexto_chars: r.contextoChars,
    contexto_truncado: r.contextoTruncado,
    itens_no_contexto: r.slugsNoContexto,
    familias_no_contexto: r.familiasNoContexto,
    evidencias_nao_conferem: r.evidenciasNaoConferem,
    segunda_opiniao: r.segundaOpiniao,
  }
}
