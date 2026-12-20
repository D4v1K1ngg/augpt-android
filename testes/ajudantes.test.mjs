import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ajuda from '../src/ajuda.js';
import * as youtube from '../src/youtube.js';
import { criarFalaContinua, entenderResposta } from '../src/conversaVoz.js';

test('ajuda: reconhece perguntas sobre o próprio app', () => {
  assert.ok(ajuda.sobreOApp('onde mudo o tema?'));
  assert.ok(ajuda.sobreOApp('como ligo a bolha do mangá?'));
  assert.ok(!ajuda.sobreOApp('qual a capital da França?'));
  assert.ok(ajuda.secoesPara('onde mudo o tema para o modo claro').length > 0);
});

test('youtube: links, quando vale vídeo e horários clicáveis', () => {
  assert.ok(youtube.ehYoutube('https://youtu.be/abc'));
  assert.ok(youtube.ehYoutube('https://m.youtube.com/watch?v=abc'));
  assert.ok(!youtube.ehYoutube('https://example.com/youtube'));
  assert.ok(youtube.valeVideo('review do galaxy s25', 'livre'));
  assert.ok(youtube.valeVideo('qualquer', 'produto'));
  assert.ok(!youtube.valeVideo('quem descobriu o brasil', 'livre'));
  const u = 'https://youtube.com/watch?v=x';
  assert.equal(youtube.linkarHorarios('veja [4:32]', u), `veja [4:32](${u}&t=272s)`);
  assert.equal(youtube.linkarHorarios('[1:02:03] fim', u), `[1:02:03](${u}&t=3723s) fim`);
  assert.equal(youtube.linkarHorarios('já [0:10](x)', u), 'já [0:10](x)');
});

test('confirmação por voz', () => {
  assert.equal(entenderResposta('Sim, pode mandar', 0), 'sim');
  assert.equal(entenderResposta('não, cancela', 0), 'nao');
  assert.equal(entenderResposta('o segundo', 3), '1');
  assert.equal(entenderResposta('hmm', 0), null);
  assert.equal(entenderResposta('', 0), null);
});

test('fala em fluxo: 1ª frase sai logo, o resto no fim, nada se perde', async () => {
  const faladas = [];
  let comecou = 0;
  const fala = criarFalaContinua(() => comecou++, async (t) => { faladas.push(t); });
  fala.alimentar('Olá! Hoje vai');
  fala.alimentar('Olá! Hoje vai chover à tarde. Leve um guarda-chuva');
  await fala.terminar('Olá! Hoje vai chover à tarde. Leve um guarda-chuva.');
  assert.equal(faladas[0], 'Olá! Hoje vai chover à tarde.'); // a 1ª fala tem pelo menos ~12 letras
  assert.equal(faladas.join(' ').replace(/\s+/g, ' ').trim(), 'Olá! Hoje vai chover à tarde. Leve um guarda-chuva.');
  assert.equal(comecou, 1);
});

test('fala em fluxo: cancelar para tudo', async () => {
  const faladas = [];
  const fala = criarFalaContinua(null, async (t) => { faladas.push(t); });
  fala.cancelar();
  fala.alimentar('Uma frase. Outra frase longa o bastante.');
  await fala.terminar('Uma frase. Outra frase longa o bastante.');
  assert.deepEqual(faladas, []);
});

test('EG2: cosseno e formatos de texto', async () => {
  const { cosseno, formatoEg2, consultaEg2 } = await import('../src/embeddings.js');
  assert.equal(cosseno([1, 0], [1, 0]), 1);
  assert.equal(cosseno([1, 0], [0, 1]), 0);
  assert.equal(cosseno([0, 0], [1, 1]), 0);
  assert.equal(formatoEg2({ texto: 'oi', titulo: 'Notas' }), 'title: Notas | text: oi');
  assert.equal(formatoEg2({ texto: 'oi' }), 'title: none | text: oi');
  assert.equal(consultaEg2('x'), 'task: search result | query: x');
});

test('tela bloqueada: o que pede desbloqueio', async () => {
  const { pedidoPessoal } = await import('../src/conversaVoz.js');
  for (const f of ['manda mensagem pro Djeison', 'o que tem na minha agenda amanhã?', 'lê minhas notas', 'me lembra de pagar a fatura']) assert.ok(pedidoPessoal(f), f);
  for (const f of ['qual a capital da França?', 'quanto é 15 por cento de 80?', 'me conta uma curiosidade sobre o espaço']) assert.ok(!pedidoPessoal(f), f);
});

test('ajuda: acha a página do assistente do celular', () => {
  assert.equal(ajuda.secoesPara('como deixo o augpt como assistente padrão no botão lateral?')[0]?.tela, 'ajustes:assistente');
  assert.equal(ajuda.secoesPara('como ligo o hey jarvis?')[0]?.tela, 'ajustes:assistente');
});

test('voz: tira o “Hey Jarvis” do começo', async () => {
  const { semPalavraDeAtivacao: f } = await import('../src/conversaVoz.js');
  assert.equal(f('Hey Jarvis, que horas são?'), 'que horas são?');
  assert.equal(f('ei jarvis qual a previsão do tempo'), 'qual a previsão do tempo');
  assert.equal(f('Jarbas me lembra de beber água'), 'me lembra de beber água');
  assert.equal(f('o que o Jarvis faz no filme?'), 'o que o Jarvis faz no filme?');
  assert.equal(f(''), '');
});
