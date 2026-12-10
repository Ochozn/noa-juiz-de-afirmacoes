# Noa: como confiar em um agente de vendas com LLM

![ci](https://github.com/Ochozn/noa-juiz-de-afirmacoes/actions/workflows/ci.yml/badge.svg)

**Noa** é um agente de vendas no WhatsApp que construí em TypeScript e Deno. O modelo entende e redige;
o código decide estado, política e regra de negócio. Este repositório mostra duas peças da pergunta
mais difícil: **como saber que ele está errado quando parece certo?**

![Arquitetura](docs/arquitetura.png)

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
- **Código do agente:** `juiz_afirmacoes*.ts` (sem o contexto) e `passk.ts`, com comentários enxugados.
- **Reduzido para publicar:** `simulador/conversa.ts`, `juiz_afirmacoes_contexto.ts`, `familias.ts` e `catalog/`,
  que no original dependem do catálogo e do banco.
- Produtos e conversas dos testes são fictícios. Desenvolvido com agentes de código, sob meu desenho,
  critérios e verificação.
