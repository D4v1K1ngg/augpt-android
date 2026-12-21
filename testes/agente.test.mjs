import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { tipoDoPedido, nomeDoLink, linksDa, rotaDe, ROTAS, ehFatual, semVazamento } from '../src/agente.js';
import { ETAPAS, faltando } from '../src/etapas.js';

test('tipo do pedido', () => {
  assert.equal(tipoDoPedido('qual o melhor fone até 300 reais?'), 'produto');
  assert.equal(tipoDoPedido('o que é computação quântica?'), 'explicacao');
});

test('nome do produto a partir do link da loja', () => {
  const u = 'https://www.amazon.com.br/BenQ-Shielding-Tecnologia-Vibrance-eQualizer/dp/B0D5QX3LVV/ref=asc_df_B0D5QX3LVV?language=pt_BR';
  assert.equal(nomeDoLink(u), 'BenQ Shielding Tecnologia Vibrance eQualizer');
  assert.equal(nomeDoLink('https://example.com/'), '');
  assert.equal(nomeDoLink('não é link'), '');
});

test('links da pergunta: sem pontuação no fim, sem repetir, no máximo 2', () => {
  assert.deepEqual(linksDa('resume https://a.com/x. e https://a.com/x, e https://b.com e https://c.com'), ['https://a.com/x', 'https://b.com']);
  assert.deepEqual(linksDa('sem link'), []);
});

test('roteador: cada pedido cai na rota certa', () => {
  assert.equal(rotaDe({ pergunta: 'o que diz esse áudio?', audios: [{}] }), 'audio');
  assert.equal(rotaDe({ pergunta: 'onde mudo o tema do app?' }), 'ajuda');
  assert.equal(rotaDe({ pergunta: 'resume https://exemplo.com/artigo' }), 'link');
  assert.equal(rotaDe({ pergunta: 'o que é isso?', imagens: ['x'] }), 'identificar');
  assert.equal(rotaDe({ pergunta: 'resume', documentos: [{}] }), 'anexo');
  assert.equal(rotaDe({ pergunta: 'quem ganhou a copa de 2002?' }), 'pesquisa');
  assert.equal(rotaDe({ pergunta: 'qualquer coisa', biblioteca: ['medicina'] }), 'biblioteca');
});

test('rotas têm nome único, quando e rodar', () => {
  const nomes = ROTAS.map((r) => r.nome);
  assert.equal(new Set(nomes).size, nomes.length);
  for (const r of ROTAS) {
    assert.equal(typeof r.quando, 'function', r.nome);
    assert.equal(typeof r.rodar, 'function', r.nome);
  }
});

test('etapas: toda chamada ui.etapa no código existe no combinado e manda os campos', () => {
  const src = new URL('../../src/', import.meta.url).pathname; // roda de testes/.saida
  const arquivos = readdirSync(src).filter((f) => f.endsWith('.js'));
  const problemas = [];
  for (const f of arquivos) {
    const txt = readFileSync(src + f, 'utf8');
    for (const m of txt.matchAll(/ui\.etapa\('(\w+)'(?:,\s*\{([^]*?)\}\s*\))?/g)) {
      const [, nome, corpo = ''] = m;
      if (!(nome in ETAPAS)) { problemas.push(`${f}: etapa desconhecida "${nome}"`); continue; }
      for (const campo of ETAPAS[nome]) {
        if (!new RegExp(`\\b${campo}\\b`).test(corpo)) problemas.push(`${f}: "${nome}" sem ${campo}`);
      }
    }
  }
  assert.deepEqual(problemas, []);
});

test('etapas: faltando()', () => {
  assert.deepEqual(faltando('ler', {}), ['paginas']);
  assert.deepEqual(faltando('ler', { paginas: [] }), []);
  assert.deepEqual(faltando('inventada', {}), []);
});

test('modelos leves: pergunta de fato vai para a pesquisa', () => {
  for (const f of ['O que balaao disse para o povo de Israel?', 'Qual foi a frase que Balaão disse?', 'Quem foi Nikola Tesla?', 'Quando acabou a segunda guerra?', 'onde fica o monte Sinai']) assert.ok(ehFatual(f), f);
  for (const f of ['o que você acha disso?', 'escreva um poema sobre o mar', 'quanto é 15 x 3', 'oi', 'me conta uma piada', 'qual o seu nome']) assert.ok(!ehFatual(f), f);
  assert.equal(semVazamento('Claro, vou falar em voz alta: Vai chover à tarde.'), 'Vai chover à tarde.');
});
