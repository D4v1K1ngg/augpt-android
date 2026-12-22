// A conversa com o Jarvis do PC: um PC de mentira com a mesma cifra do outro lado (jarvis/src/celular.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lerConvite, perguntar } from '../src/jarvis.js';

const CHAVE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const par = lerConvite(`jarvis:192.168.0.10:7778:MEU-PC:${CHAVE}`);
const aes = crypto.createHash('sha256').update(`jarvis-celular:${CHAVE}`).digest();
const abrir = (p, aad) => {
  const d = crypto.createDecipheriv('aes-256-gcm', aes, p.subarray(0, 12)).setAAD(Buffer.from(aad));
  d.setAuthTag(p.subarray(-16));
  return Buffer.concat([d.update(p.subarray(12, -16)), d.final()]);
};
const selar = (dados, aad) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', aes, iv).setAAD(Buffer.from(aad));
  const p = Buffer.concat([iv, c.update(dados), c.final(), c.getAuthTag()]);
  const t = Buffer.alloc(4); t.writeUInt32BE(p.length);
  return Buffer.concat([t, p]);
};
const J = (o) => Buffer.concat([Buffer.from([0]), Buffer.from(JSON.stringify(o))]);
/** `partes`: o que o PC responde; `estragar` mexe nos bytes; entrega em pedaços de 7 bytes. */
const pc = (partes, { estragar = (b) => b, visto = {} } = {}) => async ({ corpo }, aoDados) => {
  const pedido = visto.pedido = JSON.parse(abrir(Buffer.from(corpo), 'pedido'));
  const tudo = estragar(Buffer.concat(partes.map((p, i) => selar(p, `${pedido.n}:${i}`))));
  for (let i = 0; i < tudo.length; i += 7) aoDados(new Uint8Array(tudo.subarray(i, i + 7)));
  return { status: 200 };
};
const mudo = () => { const t = []; return { t, tocar: (pcm, taxa) => t.push([pcm.length, taxa]), fim: async () => {}, parar() { t.push('parou'); } }; };

test('convite: só endereço da rede de casa e chave inteira', () => {
  assert.deepEqual(par, { ip: '192.168.0.10', porta: 7778, nome: 'MEU-PC', chave: CHAVE });
  for (const ruim of [`jarvis:8.8.8.8:7778:PC:${CHAVE}`, `jarvis:172.40.0.1:7778:PC:${CHAVE}`, `jarvis:192.168.0.10:99999:PC:${CHAVE}`, 'jarvis:192.168.0.10:7778:PC:CURTA', 'https://example.com', '']) assert.equal(lerConvite(ruim), null, ruim);
});

test('conversa: frases em ordem, som, e o que é para mostrar', async () => {
  const tocador = mudo(); const frases = []; const visto = {}; let mostrou; let comecou = 0;
  const som = Buffer.concat([Buffer.from([1]), Buffer.alloc(100)]);
  const r = perguntar('que horas são', { par, tocador, aoComecar: () => comecou++, aoFala: (f) => frases.push(f), aoMostrar: (o) => { mostrou = o; }, rede: pc([J({ tipo: 'fala', frase: 'Um.', taxa: 24000 }), som, J({ tipo: 'espera' }), J({ tipo: 'mostrar', imagens: [] }), J({ tipo: 'fala', frase: 'Dois.', taxa: 24000 }), som, J({ tipo: 'fim' })], { visto }) });
  assert.equal(await r.fim, 'ok');
  assert.equal(visto.pedido.texto, 'que horas são');
  assert.deepEqual(frases, ['Um.', 'Dois.']);
  assert.deepEqual(tocador.t, [[100, 24000], [100, 24000]]);
  assert.equal(comecou, 1);
  assert.ok(mostrou);
});

test('sem voz no PC, quem lê é o celular', async () => {
  const lidas = [];
  assert.equal(await perguntar('oi', { par, tocador: mudo(), ler: async (f) => lidas.push(f), rede: pc([J({ tipo: 'fala', frase: 'Oi.' }), J({ tipo: 'fim' })]) }).fim, 'ok');
  assert.deepEqual(lidas, ['Oi.']);
});

test('adulterado, cortado, recusado, PC desligado e cancelado', async () => {
  const base = { par, tocador: mudo() };
  const fala = [J({ tipo: 'fala', frase: 'Um.', taxa: 1 }), J({ tipo: 'fim' })];
  const frases = [];
  assert.equal(await perguntar('a', { ...base, aoFala: (f) => frases.push(f), rede: pc(fala, { estragar: (b) => { b[30] ^= 1; return b; } }) }).fim, 'cortou');
  assert.deepEqual(frases, []);
  assert.equal(await perguntar('a', { ...base, rede: pc(fala.slice(0, 1)) }).fim, 'cortou');
  assert.equal(await perguntar('a', { ...base, rede: async () => ({ status: 403 }) }).fim, 'recusado');
  assert.equal(await perguntar('a', { ...base, rede: async () => ({ status: 0 }) }).fim, 'sem-pc');
  let parou = false;
  const c = perguntar('a', { ...base, rede: (_, __, aoIniciar) => new Promise(() => aoIniciar(() => { parou = true; })) });
  await new Promise((r) => setTimeout(r, 50));
  c.cancelar();
  assert.equal(await c.fim, 'cancelado');
  assert.ok(parou);
});
