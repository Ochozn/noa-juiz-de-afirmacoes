/**
 * Quem faz o quê. Valores padrão do código do Noa (produção pode sobrescrever por ambiente).
 * Um modelo conversa com o cliente; os outros pensam atrás, e quem orquestra é o código.
 */
export const GERADOR = 'deepseek/deepseek-v4.1-flash'
export const GERADOR_RESERVA = 'deepseek/deepseek-v4-flash'

export const AUXILIAR = 'tencent/hy4-flash'
export const AUXILIAR_RESERVA = 'z-ai/glm-5.3-flash'

/** Juiz de afirmações: de propósito, NUNCA da mesma família do gerador. */
export const JUIZ_AFIRMACOES: readonly string[] = [AUXILIAR, AUXILIAR_RESERVA]

/** Juiz offline dos evals. */
export const JUIZ_DE_EVAL = 'google/gemini-3-flash-preview'

export const PAPEIS = {
  responde_o_cliente: [GERADOR, GERADOR_RESERVA],
  entende_e_extrai: [AUXILIAR, AUXILIAR_RESERVA],
  critica_a_resposta: [AUXILIAR, AUXILIAR_RESERVA],
  julga_afirmacoes: JUIZ_AFIRMACOES,
  resume_a_sessao: [AUXILIAR, AUXILIAR_RESERVA],
  julga_nos_evals: [JUIZ_DE_EVAL],
} as const

export const familia = (modelo: string): string => modelo.split('/')[0]
