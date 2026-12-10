/**
 * NOAA ANCORAGEM — flag `NOAA_JUIZ_AFIRMACOES` (Frente 2, 19/11/2026): o juiz de AFIRMAÇÕES ATÔMICAS em cascata (`juiz_afirmacoes.ts`).
 *
 * Valores:
 *  - `off`        (PADRÃO, e o destino de QUALQUER valor desconhecido, vazio ou ausente): o juiz não roda. Nenhuma chamada ao modelo, nenhum campo novo no trace.
 *  - `medir`      roda e grava o resultado no `decision_trace`; NUNCA altera o texto nem o handoff do turno. É modo de LABORATÓRIO: só roda em turno ISOLADO
 *                 (`input.isEval === true`: simulador, replay, clone da sombra). Em turno de PRODUÇÃO equivale a `off` (custaria latência e tokens sem o dono querer),
 *                 salvo a flag explícita `NOAA_JUIZ_AFIRMACOES_PROD_MEDIR=true` (ver `modoEfetivoJuizAfirmacoes`).
 *  - `on`         veredito `escalar` vira handoff com o texto canônico `handoff_sem_base`; falha do juiz é fail-OPEN (registra e entrega).
 *  - `on_estrito` como `on`, mas a falha do juiz (timeout, JSON inválido em todos os modelos) é fail-CLOSED: escala.
 *
 * Módulo PURO (sem I-O). A leitura de `Deno.env` fica no chamador, UMA vez por turno, como `lerModoNlgDelex`.
 */

export type ModoJuizAfirmacoes = 'off' | 'medir' | 'on' | 'on_estrito'

export const NOME_DA_FLAG_JUIZ_AFIRMACOES = 'NOAA_JUIZ_AFIRMACOES'
/** Liga o `medir` do juiz TAMBÉM em produção (custo e latência por conta do dono). Só o valor exato `true` liga. */
export const NOME_DA_FLAG_JUIZ_PROD_MEDIR = 'NOAA_JUIZ_AFIRMACOES_PROD_MEDIR'

/** `off` é o padrão. Só os valores exatos (ignorando caixa e espaços nas pontas) ligam alguma coisa. */
export function lerModoJuizAfirmacoes(raw: string | null | undefined): ModoJuizAfirmacoes {
  const v = String(raw ?? '').trim().toLowerCase()
  return v === 'medir' || v === 'on' || v === 'on_estrito' ? v : 'off'
}

/**
 * O modo que o TURNO obedece. `medir` em produção (turno não isolado) vira `off`, salvo `prodMedir` exatamente `true`; `on` e `on_estrito` valem sempre; em turno
 * isolado tudo vale como foi lido. A fiação lê as DUAS flags UMA vez por turno e passa por aqui.
 */
export function modoEfetivoJuizAfirmacoes(modo: ModoJuizAfirmacoes, isolado: boolean, prodMedir: string | null | undefined): ModoJuizAfirmacoes {
  if (modo === 'medir' && !isolado && String(prodMedir ?? '').trim().toLowerCase() !== 'true') return 'off'
  return modo
}

/** O modo chama o modelo? (`off` nunca chama.) */
export function modoRodaOJuiz(modo: ModoJuizAfirmacoes): boolean {
  return modo !== 'off'
}

/** O modo pode alterar o que a cliente recebe? (`medir` nunca altera.) */
export function modoPodeAlterarOTexto(modo: ModoJuizAfirmacoes): boolean {
  return modo === 'on' || modo === 'on_estrito'
}

/** Falha do juiz derruba o turno para handoff? Só em `on_estrito`. */
export function modoFalhaFechada(modo: ModoJuizAfirmacoes): boolean {
  return modo === 'on_estrito'
}
