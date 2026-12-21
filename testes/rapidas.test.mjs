import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tipoRapido, diaPedido, cidadeDoPedido, textoHora, textoData, textoClima } from '../src/rapidas.js';
import { rotaDe, consultaEstranha, semVazamento } from '../src/agente.js';

test('respostas rápidas: reconhece hora, data e clima (inclusive frases cortadas pelo ditado)', () => {
  for (const f of ['Que horas são?', 'que hora é', 'horas']) assert.equal(tipoRapido(f), 'hora', f);
  for (const f of ['Que dia é hoje', 'que dia', 'Que dia é', 'hoje', 'e é hoje', 'qual a data de hoje?', 'amanhã é que dia']) assert.equal(tipoRapido(f), 'data', f);
  for (const f of ['Qual a previsão do tempo', 'previsão do tempo para hoje', 'vai chover amanhã?', 'como está o tempo em Vitória', 'quantos graus está fazendo']) assert.equal(tipoRapido(f), 'clima', f);
  for (const f of ['Quem foi Nicola Tesla', 'o que é mudança climática', 'temperatura do processador do s26', 'hoje eu fui ao mercado e comprei pão', 'clima organizacional na empresa']) assert.equal(tipoRapido(f), null, f);
});

test('respostas rápidas: dia e cidade do pedido', () => {
  assert.equal(diaPedido('previsão do tempo amanhã'), 1);
  assert.equal(diaPedido('e depois de amanhã?'), 2);
  assert.equal(diaPedido('vai chover hoje'), 0);
  assert.equal(cidadeDoPedido('previsão do tempo em Vitória amanhã'), 'Vitória');
  assert.equal(cidadeDoPedido('como está o tempo no Rio de Janeiro?'), 'Rio de Janeiro');
  assert.equal(cidadeDoPedido('previsão do tempo para Iconha'), 'Iconha');
  assert.equal(cidadeDoPedido('qual a previsão do tempo'), '');
  assert.equal(cidadeDoPedido('previsão do tempo para hoje'), '');
});

test('respostas rápidas: textos falados', () => {
  assert.equal(textoHora(new Date(2026, 11, 20, 13, 5)), 'São 13 horas e 5 minutos.');
  assert.equal(textoHora(new Date(2026, 11, 20, 1, 0)), 'São uma hora em ponto.');
  assert.equal(textoData('que dia é hoje', new Date(2026, 11, 20)), 'Hoje é domingo, 20 de dezembro de 2026.');
  assert.equal(textoData('amanhã é que dia', new Date(2026, 11, 31)), 'Amanhã é sexta-feira, 1 de janeiro de 2027.');
  const dados = { current: { temperature_2m: 27.4, apparent_temperature: 31, weather_code: 2 }, daily: { temperature_2m_max: [31.2, 29], temperature_2m_min: [22.1, 21], precipitation_probability_max: [60, 5], weather_code: [2, 61] } };
  assert.equal(textoClima(dados, { nome: 'Iconha' }, 0), 'Agora em Iconha faz 27 graus, parcialmente nublado, com sensação de 31. Hoje a máxima é de 31 e a mínima de 22, com 60% de chance de chuva.');
  assert.equal(textoClima(dados, { nome: '' }, 1), 'Amanhã: chuva fraca, entre 21 e 29 graus, sem chance de chuva relevante.');
});

test('roteador: pedidos rápidos não passam pelo modelo', () => {
  assert.equal(rotaDe({ pergunta: 'que dia é hoje' }), 'rapida');
  assert.equal(rotaDe({ pergunta: 'qual a previsão do tempo' }), 'rapida');
  assert.equal(rotaDe({ pergunta: 'que horas são', imagens: ['x'] }), 'anexo'); // com foto, a foto manda
});

test('modelos leves: consultas que são pedaço do prompt e prompt vazando na resposta', () => {
  assert.ok(consultaEstranha('tempo em [sua localização]'));
  assert.ok(consultaEstranha('Ou é a ÚLTIMA mensagem do usuário precisa de pesquisa na internet?'));
  assert.ok(!consultaEstranha('previsão do tempo Iconha'));
  assert.equal(semVazamento('Hoje é domingo, 20 de dezembro de 2026.\n\n## Regras\n\n- Comece DIRETO pela resposta.'), 'Hoje é domingo, 20 de dezembro de 2026.');
  assert.equal(semVazamento('Resposta normal.\n\n## Detalhes\nmais coisa'), 'Resposta normal.\n\n## Detalhes\nmais coisa');
});

test('clima em datas: dia 25, dia da semana, natal; nada de "chuva" como cidade', () => {
  const dom = new Date(2026, 11, 20); // domingo
  assert.equal(tipoRapido('vê para mim se no dia 25 de dezembro vai ter previsão de chuva'), 'clima');
  assert.equal(diaPedido('vai chover no dia 25 de dezembro?', dom), 5);
  assert.equal(diaPedido('previsão para o dia 25', dom), 5);
  assert.equal(diaPedido('vai chover dia 2?', dom), 13); // dia 2 já passou neste mês: o de janeiro
  assert.equal(diaPedido('e no natal?', dom), 5);
  assert.equal(diaPedido('vai chover no sábado?', dom), 6);
  assert.equal(diaPedido('previsão para domingo que vem', dom), 7);
  assert.equal(diaPedido('previsão 31/12', dom), 11);
  assert.equal(diaPedido('previsão do tempo para hoje', dom), 0);
  assert.equal(cidadeDoPedido('vê para mim se no dia 25 de dezembro vai ter previsão de chuva'), '');
  assert.equal(cidadeDoPedido('vai chover no dia 25 em Vitória'), 'Vitória');
  const dados = { daily: { time: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'], temperature_2m_max: [0, 0, 0, 0, 0, 29.6], temperature_2m_min: [0, 0, 0, 0, 0, 21.2], precipitation_probability_max: [0, 0, 0, 0, 0, 70], weather_code: [0, 0, 0, 0, 0, 63] } };
  assert.equal(textoClima(dados, { nome: 'Iconha' }, 5), 'Na sexta-feira, dia 25 em Iconha: chuva moderada, entre 21 e 30 graus, com 70% de chance de chuva.');
});
