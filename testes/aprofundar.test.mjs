import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirOferta, respostaAOferta, pedido, escolherReforco, TEXTO } from '../src/aprofundar.js';
import { comecoFalado } from '../src/conversaVoz.js';

test('oferta: aparece em temas com resposta curta, não em conversa à toa nem rotas especiais', () => {
  const curta = 'Nikola Tesla foi um inventor sérvio-americano conhecido pela corrente alternada.';
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: true }), 'aprofundar');
  assert.equal(decidirOferta({ pergunta: 'qual o melhor celular de 2026?', resposta: curta, leve: true }), 'pesquisar');
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: true, r: { fontes: [{}] } }), 'aprofundar');
  assert.equal(decidirOferta({ pergunta: 'obrigado pela ajuda', resposta: 'De nada!', leve: true }), null);
  assert.equal(decidirOferta({ pergunta: 'que dia é hoje', resposta: 'Hoje é domingo.', leve: true, r: { rota: 'rapida' } }), null);
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: false }), null); // padrão: só leves
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: false, quando: 'sempre' }), 'aprofundar');
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: true, quando: 'nunca' }), null);
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: curta, leve: true, jaAprofundou: true }), null);
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: 'Quer saber de qual Tesla?', leve: true }), null);
  assert.equal(decidirOferta({ pergunta: 'Quem foi Nikola Tesla?', resposta: 'x'.repeat(2000), leve: true }), null);
  assert.ok(TEXTO.aprofundar.endsWith('?') && TEXTO.pesquisar.endsWith('?'));
});

test('oferta: entende o “sim” e variações, mas não engole pergunta nova', () => {
  for (const f of ['Sim', 'sim, por favor', 'pode', 'quero', 'claro!', 'manda']) assert.equal(respostaAOferta(f), 'sim', f);
  for (const f of ['aprofunda', 'quero mais detalhes', 'explica melhor']) assert.equal(respostaAOferta(f), 'aprofundar', f);
  for (const f of ['pesquisa mais', 'sim, pesquise na internet']) assert.equal(respostaAOferta(f), 'pesquisar', f);
  assert.equal(respostaAOferta('resume'), 'resumir');
  for (const f of ['não', 'agora não', 'não precisa, obrigado']) assert.equal(respostaAOferta(f), 'nao', f);
  for (const f of ['sim, e quem inventou o rádio e a televisão?', 'qual a capital da França?', 'me lembra de beber água às 15h']) assert.equal(respostaAOferta(f), null, f);
});

test('oferta: pedidos montados', () => {
  assert.deepEqual(pedido('pesquisar', 'melhor fone').opcoes, { modo: 'sempre', profundidade: 'normal', semRotas: true });
  assert.equal(pedido('aprofundar', 'Quem foi Tesla?').opcoes.modo, 'nunca');
  assert.ok(pedido('aprofundar', 'Quem foi Tesla?').pergunta.includes('Quem foi Tesla?'));
  assert.ok(/Resuma/.test(pedido('resumir', '').pergunta));
});

test('modelo de reforço: o maior baixado quando o atual é leve', () => {
  const cat = [{ id: 'gemma4-e4b' }, { id: 'gemma4-e2b' }, { id: 'qwen35-4b' }, { id: 'lfm25-vl-450m', leve: true }];
  const leve = cat[3];
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set(['gemma4-e4b', 'gemma4-e2b']) })?.id, 'gemma4-e2b');
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set(['gemma4-e4b']) })?.id, 'gemma4-e4b');
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set(['qwen35-4b']) })?.id, 'qwen35-4b');
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set() }), null);
  assert.equal(escolherReforco({ atual: cat[0], catalogo: cat, baixados: new Set(['gemma4-e2b']) }), null);
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set(['gemma4-e2b']), escolha: 'nenhum' }), null);
  assert.equal(escolherReforco({ atual: leve, catalogo: cat, baixados: new Set(['gemma4-e2b', 'gemma4-e4b']), escolha: 'gemma4-e4b' })?.id, 'gemma4-e4b');
});

test('voz: resposta longa fala só o começo', () => {
  assert.equal(comecoFalado('## Tesla\n\nFoi inventor [1]. Criou a corrente alternada. Morreu em 1943. Teve 300 patentes.'), 'Foi inventor. Criou a corrente alternada. O resto deixei escrito no chat.');
  assert.equal(comecoFalado('Curta. Só duas.'), 'Curta. Só duas.');
});
