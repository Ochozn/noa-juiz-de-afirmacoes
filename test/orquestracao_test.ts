import { assert, assertEquals } from 'jsr:@std/assert@1'
import { familia, GERADOR, GERADOR_RESERVA, JUIZ_AFIRMACOES, JUIZ_DE_EVAL } from '../src/orquestracao/modelos.ts'
import { marcarModeloFrio, modelosAuxDaVez, motivoDeFalha, resetarDisjuntorAux } from '../src/orquestracao/resiliencia.ts'

Deno.test('nenhum juiz é da família de quem gera a resposta', () => {
  const geradores = new Set([GERADOR, GERADOR_RESERVA].map(familia))
  for (const juiz of [...JUIZ_AFIRMACOES, JUIZ_DE_EVAL]) assert(!geradores.has(familia(juiz)), juiz)
})

Deno.test('classifica a falha para decidir o que fazer', () => {
  assertEquals(motivoDeFalha('429 Too Many Requests'), '429')
  assertEquals(motivoDeFalha('503 upstream'), '5xx')
  assertEquals(motivoDeFalha('timeout'), 'timeout')
})

Deno.test('disjuntor: modelo frio vai para o fim, nunca é descartado, e volta depois', () => {
  resetarDisjuntorAux()
  marcarModeloFrio('a', 30_000, '429', 1_000)
  assertEquals(modelosAuxDaVez(['a', 'b'], 2_000), ['b', 'a'])
  assertEquals(modelosAuxDaVez(['a', 'b'], 32_000), ['a', 'b'])
})
