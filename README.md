# Noa: como confiar em um agente de vendas com LLM

![ci](https://github.com/Ochozn/noa-juiz-de-afirmacoes/actions/workflows/ci.yml/badge.svg)

**Noa** é um agente de vendas no WhatsApp que construí em TypeScript e Deno. O modelo entende e redige;
o código decide estado, política e regra de negócio. Este repositório mostra o desenho e as peças que respondem à pergunta
mais difícil: **como saber que ele está errado quando parece certo?**

## Arquitetura: um modelo responde, outros pensam atrás

```mermaid
flowchart LR
  C([Cliente no WhatsApp]) --> I[Ingestão e segurança<br/>código]
  I --> E[Entende e extrai estado<br/>hy4-flash, reserva glm-5.3-flash]
  E --> P[Política de diálogo<br/>código decide o próximo passo]
  P --> K[(Catálogo e regras<br/>fonte de verdade)]
  K --> G[RESPONDE O CLIENTE<br/>deepseek-v4.1-flash]
  G --> R[Regras duras e ancoragem<br/>código]
  R --> X[Crítico<br/>hy4-flash]
  X --> J[Juiz de afirmações<br/>hy4-flash + 2ª opinião glm]
  J -->|aprovado| C
  J -->|sem base| H([Pessoa])
  G -. offline .-> V[Evals: juiz gemini-3-flash<br/>e cliente simulado]
```

É um **pipeline multi-modelo com papéis especializados**. Os modelos não conversam entre si: o código
orquestra, guarda o estado e decide. O juiz é opcional por flag.

![Camadas do TOD](docs/arquitetura.png)

## Resiliência: o atendimento não cai quando um modelo cai
Disjuntor por modelo, orçamento de tempo por tarefa e por tentativa, e degradação registrada no rastro.
Código: [`resiliencia.ts`](src/orquestracao/resiliencia.ts) · papéis em [`modelos.ts`](src/orquestracao/modelos.ts),
com um teste que impede o juiz de ser da mesma família de quem responde.

## 1. Juiz de afirmações (integrado ao turno atrás de flag)

| Decisão | Por quê |
|---|---|
| Só vai ao juiz o que nenhuma regra cobre | custo e latência zero no resto |
| Evidência citada pelo juiz é conferida por código | evidência inventada não vira aprovação |
| Escalar exige a opinião de um segundo modelo | nunca juiz único |
| Lista vazia não é "tudo certo" | é o jeito mais fácil de um juiz deixar passar |
| Orçamento de tempo com piso por modelo | um modelo pendurado não come a reserva |
| `off`, `medir`, `on`, `on_estrito` | mede antes de agir |

Código: [`src/ancoragem/juiz_afirmacoes.ts`](src/ancoragem/juiz_afirmacoes.ts)

## 2. Simulador de usuário e pass^k

![Avaliação](docs/avaliacao.png)

Um LLM faz o cliente e conversa em vários turnos. Como nenhum dos dois lados é determinístico,
uma rodada boa pode ser sorte: **pass^k** exige que todas as K repetições passem, separa instável de
ruim e descarta como evidência a rodada com infraestrutura degradada.

Código: [`src/simulador`](src/simulador)

## Um turno por dentro
![Um turno](docs/um-turno.png)

## Rodar
    deno task check
    deno task test

Sem chave de API: os modelos são injetados, e por isso cada falha pode ser encenada.

## O que é real aqui
- **Código do agente:** `juiz_afirmacoes*.ts` (sem o contexto), `resiliencia.ts` e `passk.ts`, com comentários enxugados.
- **Reduzido para publicar:** `simulador/conversa.ts`, `juiz_afirmacoes_contexto.ts`, `familias.ts` e `catalog/`,
  que no original dependem do catálogo e do banco.
- Produtos e conversas dos testes são fictícios. Desenvolvido com agentes de código, sob meu desenho,
  critérios e verificação.
