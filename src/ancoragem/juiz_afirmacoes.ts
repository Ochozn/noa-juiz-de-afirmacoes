/**
 * NOAA ANCORAGEM — juiz de AFIRMAÇÕES ATÔMICAS em CASCATA (Frente 2, 19/11/2026). Ligado em `runNoaaTurn.ts` atrás de `NOAA_JUIZ_AFIRMACOES` (padrão `off`; a fiação e o contrato
 * estão em `juiz_afirmacoes_turno.ts`). `medir` só roda em turno isolado (ver `juiz_afirmacoes_flag.ts`).
 *
 * PROBLEMA: cada regra determinística cobre UM padrão observado (alérgeno negado, feriado, horário de loja...). A cliente real traz frases que nenhuma regra viu
 * ("dá pra estacionar na região", "o Naked de pistache é cítrico"). A literatura (FActScore, VeriScore, MiniCheck, CoVe) decompõe o texto em afirmações atômicas e
 * verifica cada uma contra a FONTE (catálogo + regras do negócio). Aqui isso é só o ÚLTIMO degrau de uma cascata, nunca a única barreira (um juiz LLM super-aceita).
 *
 * CASCATA (a ordem é o desenho):
 *  (a) a sentença JÁ coberta por regra determinística, por marcador deslexicalizado ou por texto canônico NÃO vai ao juiz (`extrairCandidatas`); texto sem candidata
 *      a afirmação fatual (heurística barata) NÃO chama o modelo: custo e latência zero.
 *      PROCEDÊNCIA (Correção 4): o que o CÓDIGO escreveu (marcadores `⟦resumo:pedido⟧`, `⟦frete:pedido⟧`, `⟦data:entrega⟧`, `⟦loja:…⟧`, `⟦preco:…⟧`) nunca é afirmação do modelo. O chamador
 *      entrega o texto com os marcadores no lugar das faixas renderizadas em `textoParaCandidatas` (`juiz_afirmacoes_procedencia.ts`); `texto` (renderizado) segue sendo o que o contexto
 *      lê para achar os itens citados.
 *  (a2) EVIDÊNCIA CONFERIDA (correção 2, N2 do avaliador): `suportada` só vale se o campo `evidencia` aparece no contexto que o juiz recebeu (`juiz_afirmacoes_evidencia.ts`); senão
 *      vira `sem_base` (o juiz LLM super-aceita, e uma evidência inventada não pode virar aprovação).
 *  (b) `contradita` (qualquer tipo) ou `sem_base` de tipo de ALTO RISCO (alergeno, preco, capacidade, prazo, horario, disponibilidade, composicao) => QUER escalar. Escalar de verdade exige
 *      SEGUNDA OPINIÃO de OUTRO modelo (o da reserva): concordou (também quer escalar, no mesmo tipo) => `escalar`; discordou => `registrar`; a segunda opinião falhou ou não existe =>
 *      `registrar` (fail-open; em `on_estrito` escala). NUNCA juiz único em `on`. O custo da 2ª chamada só existe quando a 1ª quer escalar.
 *      DECISÃO DOCUMENTADA deste módulo, além do enunciado (briefing: só alto risco escala): `contradita` de tipo LEVE (`outro`, `politica`) também escala. Razão: `contradita`
 *      é a fonte dizendo o CONTRÁRIO do que a Noa escreveu (afirmação errada com prova), enquanto `sem_base` é só lacuna de dado. Só a lacuna de tipo leve é registrada.
 *      Coberto por `juiz_afirmacoes.test.ts` ("contradita de tipo leve escala; sem_base leve só registra").
 *  (b2) PRIORIDADE DE ESCALADA (Correção 4, 20/11/2026): `sem_base` com evidência "nenhum campo cobre" sobre uma afirmação que só REPETE fato do turno (frete, total, data, hora, loja,
 *      antecedência: `fatosVerificados`, montados pelo código em `juiz_afirmacoes_fatos.ts`) é `registrar`, nunca `escalar`: o código gerou ou validou esse fato e a ancoragem de valores
 *      o confere. O juiz só escala por afirmação sobre CATÁLOGO ou REGRA que os fatos do turno não cobrem (conteúdo além do que o código escreveu: `juiz_afirmacoes_repete_fato.ts`) e que o
 *      segundo modelo também considere sem base. `contradita` continua escalando em qualquer caso (a fonte diz o contrário). Coberto por `juiz_afirmacoes_correcao4.test.ts`.
 *  (c) `sem_base` de tipo `outro` ou `politica` => `registrar` (vai ao trace, não bloqueia).
 *  (d) o juiz falhou ou estourou o tempo => FAIL-OPEN: `registrar` com a falha gravada (nunca derruba o turno). Só em `on_estrito` a falha é FAIL-CLOSED (`escalar`).
 *      Resposta do juiz que NÃO prova nada também é falha: lista vazia (`{"afirmacoes":[]}`) com candidatas > 0 vira `resposta_invalida` (tenta o próximo modelo) e NUNCA conta como `ok`.
 *
 * MODOS (`NOAA_JUIZ_AFIRMACOES`, ver `juiz_afirmacoes_flag.ts`): `off` (padrão, nada roda) | `medir` (roda, grava, NUNCA altera) | `on` | `on_estrito`.
 *
 * CHAMADA: a chamada ao modelo é INJETADA (`ChamadaDoJuiz`); a ligação real com `callLLMWithMeta` está em `juiz_afirmacoes_llm.ts`. O laço troca de modelo quando a
 * resposta não passa pelo parser estrito (L-R117: JSON inválido com HTTP 200 não aciona a reserva da `callLLMWithMeta`). O TEMPO é um orçamento TOTAL do juiz
 * (`TIMEOUT_JUIZ_MS_PADRAO`, 8000 ms desde a Correção 17d; o padrão E o teto vêm de `NOAA_JUIZ_TIMEOUT_MS` quando definida, lida pelo TURNO também), dividido entre os modelos com PISO por modelo (`limiteDaTentativaJuizMs`): a 1ª tentativa tem no máximo 5 s e as reservas sempre sobram com >= piso.
 *
 * LATÊNCIA MEDIDA (flash-lite, simulador camp5, 20/11/2026): p50 1,6 s e p95 2,1 s por chamada; na Fase A real de 22/11 (prompt real) o lite deu 175 timeouts do juiz com 1500 ms.
 * 22/11 (sonda, prompt curto): 3.5-flash `effort:'minimal'` p50 1,66 s / p90 2,16 s; 3.1-flash-lite p50 1,25 s / p90 5,46 s. Por isso o padrão subiu para 4000 ms (ver `TIMEOUT_JUIZ_MS_PADRAO`).
 * A 2ª opinião precisa de mais um tempo: `on` EXIGE orçamento >= 3000 ms (`ORCAMENTO_MINIMO_PARA_ON_MS`) OU execução em PARALELO ao resto do turno.
 *
 * Módulo PURO exceto pela chamada injetada e pelo relógio (também injetável).
 */
import type { CatalogoItem } from '../catalog/repository.ts'
import { extrairCandidatas, montarContextoVerificacao, montarPromptDoJuiz, type MensagemDoJuiz } from './juiz_afirmacoes_contexto.ts'
import { type ContextoDeEvidencia, evidenciaConfere } from './juiz_afirmacoes_evidencia.ts'
import { modoFalhaFechada, modoPodeAlterarOTexto, modoRodaOJuiz, type ModoJuizAfirmacoes } from './juiz_afirmacoes_flag.ts'
import { repeteFatoDoTurno } from './juiz_afirmacoes_repete_fato.ts'
import { parsearRespostaDoJuiz, TIPOS_DE_ALTO_RISCO, type AfirmacaoJulgada, type MotivoParseInvalido, type TipoAfirmacao } from './juiz_afirmacoes_parser.ts'

/**
 * Orçamento total do juiz. É também o TETO: valor maior que isto é cortado (a latência do turno é do cliente).
 * CORREÇÃO 17d: 5000 -> 8000 ms com limite e piso POR TENTATIVA (ver abaixo). O histórico a seguir descreve valores anteriores.
 * CORREÇÃO 15 (22/11/2026): 4000 -> 5000 ms, pela latência MEDIDA do HY4 (`tencent/hy4-flash`, p50 2,6 s / p90 3,3 s nas 6 tarefas reais; 5 s = p90 x 1,5, e o juiz roda em paralelo ao resto do turno).
 * HISTÓRICO, CORREÇÃO 12 (22/11/2026): 1500 -> 4000 ms. Com 1500 ms os 175 timeouts do juiz na Fase A eram do modelo lento (3.1-flash-lite: p50 1,25 s, p90 5,46 s medidos
 * em 22/11), não de provedor caído. MEDIDO no `google/gemini-3.5-flash` com `reasoning:{effort:'minimal'}` (prompt curto, n=10, 0 falhas): p50 1,66 s, p90 2,16 s.
 * 4000 ms = p90 de 1 chamada x ~1,85, folga para o prompt REAL do juiz (contexto de catálogo + 900 tokens de saída, MAIOR que o da sonda: NÃO MEDIDO, o smoke mede
 * a latência por tarefa). Cabe 1 chamada na cauda; a 2ª opinião (só quando a 1ª quer escalar) usa o que sobrar e, se faltar, cai em `registrar` (fail-open).
 * O teto agregado do turno continua mandando: `executarJuizDoTurno` usa `min(padrão, deadlineAtMs - agora)`.
 */
export const TIMEOUT_JUIZ_MS_PADRAO = 8000
export const TIMEOUT_JUIZ_MS_TETO = 8000
/**
 * CORREÇÃO 17d (22/11/2026, revisão independente B): o orçamento de 5 s era só 1,5x o p90 do HY4 (3,3 s) e a cascata é SEQUENCIAL: se o 1º modelo estourava, o GLM e a 2ª opinião ficavam com ~0 ms,
 * a reserva não existia na prática. Agora o orçamento TOTAL é 8 s e CADA tentativa tem um limite próprio que SEMPRE deixa um PISO para os modelos que faltam (`limiteDaTentativaJuizMs`):
 * a 1ª tentativa não passa de 5 s (1,5x o p90 medido) e o resto vai para as reservas. O orçamento continua configurável por `NOAA_JUIZ_TIMEOUT_MS` (100 a 30000, vira padrão E teto).
 */
export const TIMEOUT_1A_TENTATIVA_JUIZ_MS = 5000
/** Tempo reservado a CADA modelo que ainda falta depois do da vez (p90 do GLM-flash não medido; 2 s cobre a mediana medida das tarefas curtas, 2,5 a 2,9 s do HY4 não: é piso, não meta). */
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
/** Orçamento mínimo para ligar `on` (a 2ª opinião soma uma chamada de outro modelo): abaixo disso, `NOAA_JUIZ_TIMEOUT_MS` precisa subir ou o juiz rodar em paralelo. O padrão (5000) já cumpre. */
export const ORCAMENTO_MINIMO_PARA_ON_MS = 3000
/** Orcamento efetivo do juiz: `NOAA_JUIZ_TIMEOUT_MS` (so para CALIBRAR a latencia real do modelo; ausente/invalido = 5000, o padrao de producao). Lido a cada chamada, sem efeito colateral. */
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
  /** a afirmação só repete fato do turno (Correção 4): registrada, não escalada. */
  readonly repeteFato?: true
}

export interface DecisaoDaCascata {
  readonly veredito: VereditoDoJuiz
  readonly gatilhos: readonly GatilhoDoVeredito[]
}

/** `sem_base` que o juiz justificou com "nenhum campo cobre" (inclui a `suportada` cuja evidência não conferiu: o juiz achou que tinha fonte, o código não achou). */
const EVIDENCIA_SEM_CAMPO_RE = /^(?:evidencia_nao_confere:\s*)?nenhum campo cobre/i

/**
 * Ramos (b) e (c) da cascata, sobre as afirmações que o parser aceitou. Pura. `repeteFato` (Correção 4, prioridade de escalada): quando a afirmação `sem_base` com evidência "nenhum campo
 * cobre" só repete fato do turno, o gatilho é `c` (registra, não escala) e vai marcado `repeteFato`.
 */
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
      // 17d: limite da TENTATIVA (não o do orçamento todo): o modelo que pendura não come o tempo das reservas. `esgotou` só significa que o orçamento TOTAL acabou.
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
    // defesa final: nenhum erro deste módulo derruba o turno (L-R120: o caminho fail-open também fica registrado).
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
