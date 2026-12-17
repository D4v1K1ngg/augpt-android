/**
 * AuGPT Android — o chat. Pesquisa na web + voz + modelo local.
 * Ajustes, seletor de modelo e gaveta de conversas ficam em src/ui/.
 */
import { App } from '@capacitor/app';
import { $, cfg, salvarCfg, estado, modeloAtual, acharModelo, aviso, ICONES, ouvir as ouvirEvento, avisar, registrarVelocidade } from './estado.js';
import * as motor from './motor.js';
import { responder, PROFUNDIDADE, resumirConversa, tokensDe } from './agente.js';
import { ouvir, pararDeOuvir, estaOuvindo, falar, calar } from './voz.js';
import { md, esc } from './md.js';
import { usarSearxng, testarSearxng } from './pesquisa.js';
import * as sx from './searxng.js';
import * as conv from './conversas.js';
import * as dl from './downloads.js';
import * as embeddings from './embeddings.js';
import { aparelho, avaliar, recomendar } from './aparelho.js';
import { todosModelos } from './estado.js';
import { folhaAberta, voltarFolha } from './ui/folha.js';
import { abrirAjustes, configurarAjustes, aplicarAparencia, atualizarPainelSearxng } from './ui/ajustes.js';
import { abrirSeletor, configurarSeletor } from './ui/seletor.js';
import { abrirGaveta, fecharGaveta, gavetaAberta, configurarGaveta } from './ui/gaveta.js';
import { abrirPrimeirosPassos } from './ui/primeiros.js';

/** A conversa aberta: { id, titulo, modelo, criada, atualizada, mensagens: [{ role, content, fontes?, info? }] } */
let atual = conv.nova(cfg.modelo);

/* ------------------------------ SearXNG ------------------------------ */

async function prepararSearxng({ iniciarSeParado = true } = {}) {
  const url = cfg.searxng === 'termux' ? sx.URL_LOCAL : cfg.searxng === 'externo' ? cfg.searxngUrl : '';
  usarSearxng(url);
  if (!url) { estado.searxng = 'off'; return atualizarModo(); }
  estado.searxng = 'iniciando';
  atualizarModo();
  let ok = await testarSearxng(url);
  if (!ok && cfg.searxng === 'termux' && iniciarSeParado && motor.nativo) {
    try { ok = await sx.iniciar(); } catch (e) { console.warn('[searxng]', e); }
  }
  estado.searxng = ok ? 'ok' : 'fora';
  atualizarModo();
  return ok;
}

/* ------------------------------ topo e modo ------------------------------ */

const rolar = (forcar) => {
  const c = $('conversa');
  if (forcar || c.scrollHeight - c.scrollTop - c.clientHeight < 160) c.scrollTop = c.scrollHeight;
};

function atualizarTopo() {
  const m = modeloAtual();
  const chip = $('chipModelo');
  const carregado = !!m && motor.modeloCarregado() === m.id;
  chip.classList.toggle('pronto', carregado);
  chip.classList.toggle('carregando', estado.carregando);
  const be = carregado ? motor.backendCarregado() : null;
  $('nomeModelo').textContent = !m ? 'escolher modelo' : estado.carregando ? `${m.nome} · carregando…` : `${m.nome}${be ? ` · ${be.toUpperCase()}${motor.mtpCarregado() ? ' + MTP' : ''}` : ''}`;
  $('orbe').classList.toggle('trabalhando', estado.gerando || estado.carregando);
}

/** Jeitos de responder prontos: cada um ajusta a pesquisa e a profundidade juntas. */
const PRESETS = [
  ['rapido', 'Rápido', 'Busca só quando precisa, 3 páginas', { modo: 'auto', profundidade: 'rapida' }],
  ['auto', 'Automático', 'Decide quando buscar, 5 páginas e confere', { modo: 'auto', profundidade: 'normal' }],
  ['pesquisa', 'Pesquisa', 'Sempre busca, 5 páginas e confere', { modo: 'sempre', profundidade: 'normal' }],
  ['profundo', 'Profundo', 'Sempre busca, 8 páginas e 2 rodadas', { modo: 'sempre', profundidade: 'funda' }],
  ['conversa', 'Só conversa', 'Sem internet, só o modelo', { modo: 'nunca' }],
];
const presetAtual = () => PRESETS.find(([, , , v]) => v.modo === cfg.modo && (!v.profundidade || v.profundidade === cfg.profundidade));

function atualizarModo() {
  const b = $('btnModo');
  const p = presetAtual();
  b.innerHTML = `${ICONES.raio}${p ? p[1] : 'Personalizado'}${ICONES.seta}`;
  b.classList.toggle('ligada', cfg.modo !== 'nunca');
  const sxTxt = { ok: ' · SearXNG ✓', iniciando: ' · SearXNG iniciando…', fora: ' · SearXNG fora do ar' }[estado.searxng] || '';
  $('dica').textContent = `${p ? p[2] : `Pesquisa ${cfg.modo} · ${PROFUNDIDADE[cfg.profundidade].nome}`}${sxTxt}`;
}
function fecharMenuModo() { $('menuModo').hidden = true; }
$('btnModo').onclick = (e) => {
  e.stopPropagation();
  const menu = $('menuModo');
  if (!menu.hidden) return fecharMenuModo();
  const atualId = presetAtual()?.[0];
  menu.innerHTML = PRESETS.map(([id, nome, dica]) => `<button type="button" data-p="${id}" class="${id === atualId ? 'sel' : ''}"><b>${nome}</b><small>${dica}</small></button>`).join('');
  menu.hidden = false;
};
$('menuModo').onclick = (e) => {
  const id = e.target.closest('[data-p]')?.dataset.p;
  const p = PRESETS.find((x) => x[0] === id);
  if (!p) return;
  Object.assign(cfg, p[3]);
  salvarCfg();
  fecharMenuModo();
  atualizarModo();
  aviso(`Modo ${p[1]}`);
};
document.addEventListener('click', (e) => { if (!e.target.closest('#menuModo')) fecharMenuModo(); });

/* ------------------------------ modelo ------------------------------ */

async function garantirModelo() {
  const m = modeloAtual();
  if (!m) { abrirSeletor(); throw new Error('Escolha um modelo para começar.'); }
  if (!(await motor.baixado(m))) { abrirAjustes('modelos'); throw new Error(`O ${m.nome} ainda não foi baixado.`); }
  if (motor.modeloCarregado() === m.id) return;
  estado.carregando = true;
  atualizarTopo();
  try {
    await motor.carregar(m, { threads: cfg.threads, contexto: cfg.contexto, gpu: cfg.gpu, mtp: cfg.mtp });
  } finally {
    estado.carregando = false;
    atualizarTopo();
  }
}

/** Troca o modelo em uso (seletor do chat ou Ajustes → Modelos) e já carrega. */
async function trocarModelo(id) {
  if (estado.gerando) return aviso('Espere a resposta terminar para trocar de modelo.');
  const m = acharModelo(id);
  if (!m) return;
  cfg.modelo = id;
  salvarCfg();
  atual.modelo = id;
  avisar('modelo');
  atualizarTopo();
  if (!atual.mensagens.length) boasVindas();
  try {
    await garantirModelo();
    aviso(`${m.nome} pronto${motor.backendCarregado() ? ` (${motor.backendCarregado().toUpperCase()})` : ''}`);
  } catch (e) {
    aviso(e.message, 5000);
  }
  avisar('modelo');
}

/* ------------------------------ conversa na tela ------------------------------ */

async function boasVindas() {
  const c = $('conversa');
  const m = modeloAtual();
  const temModelo = m && (await motor.baixado(m)) > 0;
  if (!temModelo) {
    const a = await aparelho();
    const rec = recomendar(todosModelos(), a);
    const baixandoAlgum = todosModelos().some((x) => dl.baixando(x.id));
    c.innerHTML = `<div class="boas-vindas">
      <div class="orbe"><i></i></div>
      <h1>AuGPT no seu celular</h1>
      <p>Pesquisa na web, voz e um modelo de IA rodando direto no aparelho. Para começar, baixe um modelo (uma vez só).</p>
      ${rec ? `<div class="cartao-rec"><small>Recomendado para o seu ${esc(a.modelo)}</small><b>${esc(rec.nome)}</b><span>${esc(avaliar(rec, a).texto)} · ${rec.gb} GB</span></div>` : ''}
      ${baixandoAlgum ? '<button class="botao" id="bvVer" type="button">Ver o download</button>' : `<button class="botao" id="bvBaixar" type="button">${rec ? `Baixar ${esc(rec.nome)}` : 'Escolher modelo'}</button>`}
      <button class="botao secundario pequeno" id="bvOutros" type="button">Ver todos os modelos</button>
    </div>`;
    $('bvBaixar')?.addEventListener('click', async () => {
      if (!rec) return abrirAjustes('modelos');
      cfg.modelo = rec.id;
      salvarCfg();
      try { await dl.iniciar(rec); } catch (e) { aviso(e.message, 5000); }
      abrirAjustes('modelos');
    });
    $('bvVer')?.addEventListener('click', () => abrirAjustes('modelos'));
    $('bvOutros').onclick = () => abrirAjustes('modelos');
    return;
  }
  const ideias = [
    'Melhores fones intra-auriculares para PUBG no PC',
    'RTX 5070 Ti ou 5080: qual vale mais a pena hoje?',
    'Quais as notícias de tecnologia de hoje?',
    'Me explica como funciona o DLSS 4',
  ];
  c.innerHTML = `<div class="boas-vindas">
    <div class="orbe"><i></i></div>
    <h1>O que vamos pesquisar?</h1>
    <p>Pergunte digitando ou toque no microfone.</p>
    <div class="sugestoes">${ideias.map((i) => `<button class="sugestao" type="button">${esc(i)}</button>`).join('')}</div>
  </div>`;
  c.querySelectorAll('.sugestao').forEach((b) => (b.onclick = () => enviar(b.textContent)));
}

function desenharUsuario(texto, indice) {
  const el = document.createElement('div');
  el.className = 'msg usuario';
  el.innerHTML = `<button class="icone editar" type="button" aria-label="Editar">${ICONES.lapis}</button><div class="balao">${esc(texto)}</div>`;
  el.querySelector('.editar').onclick = () => comecarEdicao(indice);
  $('conversa').append(el);
  return el;
}

function cartoesFontes(fontes) {
  const d = document.createElement('div');
  d.className = 'fontes';
  d.innerHTML = fontes
    .map((f) => `<a class="fonte" href="${esc(f.url)}" target="_blank" rel="noopener"><b>${f.n}</b><span class="site">${esc(f.site)}</span><span class="tit">${esc(f.titulo)}</span></a>`)
    .join('');
  return d;
}

function barraAcoes(m) {
  const d = document.createElement('div');
  d.className = 'acoes';
  const ultima = atual.mensagens[atual.mensagens.length - 1] === m;
  d.innerHTML = `<button class="icone" data-a="falar" aria-label="Ler em voz alta">${ICONES.falar}</button>
    <button class="icone" data-a="copiar" aria-label="Copiar">${ICONES.copiar}</button>
    ${ultima ? `<button class="icone" data-a="refazer" aria-label="Refazer">${ICONES.refazer}</button>` : ''}
    <span class="info">${m.info ? esc(m.info) : ''}</span>`;
  d.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'falar') {
      if (d.dataset.falando) { delete d.dataset.falando; calar(); return; }
      d.dataset.falando = 1;
      aviso('Lendo… toque de novo para parar');
      await falar(m.content, { velocidade: cfg.velocidadeVoz });
      delete d.dataset.falando;
    }
    if (a === 'copiar') { await navigator.clipboard?.writeText(m.content).catch(() => {}); aviso('Copiado'); }
    if (a === 'refazer' && !estado.gerando) {
      const pergunta = atual.mensagens[atual.mensagens.length - 2]?.content;
      atual.mensagens = atual.mensagens.slice(0, -2);
      redesenhar();
      if (pergunta) enviar(pergunta);
    }
  };
  return d;
}

function desenharResposta(m) {
  const el = document.createElement('div');
  el.className = 'msg assistente';
  el.innerHTML = `<div class="resposta">${md(m.content, m.fontes)}</div>`;
  if (m.fontes?.length) el.append(cartoesFontes(m.fontes));
  el.append(barraAcoes(m));
  $('conversa').append(el);
  return el;
}

function desenharMensagens() {
  const c = $('conversa');
  c.innerHTML = '';
  if (atual.resumo) {
    const r = document.createElement('details');
    r.className = 'resumo-anterior';
    r.innerHTML = `<summary>Continuação de uma conversa anterior</summary><div class="resposta">${md(atual.resumo)}</div>`;
    c.append(r);
  }
  atual.mensagens.forEach((m, i) => (m.role === 'user' ? desenharUsuario(m.content, i) : desenharResposta(m)));
}

function redesenhar() {
  fimEdicao();
  atualizarMemoria();
  if (!atual.mensagens.length && !atual.resumo) { $('conversa').innerHTML = ''; return boasVindas(); }
  desenharMensagens();
  rolar(true);
}

/* ------------------------------ editar e reenviar ------------------------------ */

function comecarEdicao(indice) {
  if (estado.gerando) return aviso('Espere a resposta terminar.');
  const m = atual.mensagens[indice];
  if (!m) return;
  estado.editando = indice;
  entrada.value = m.content;
  ajustarAltura();
  $('barraEdicao').hidden = false;
  $('avisoMemoria').hidden = true;
  entrada.focus();
}
function fimEdicao() {
  estado.editando = null;
  $('barraEdicao').hidden = true;
}
$('cancelarEdicao').onclick = () => { fimEdicao(); entrada.value = ''; ajustarAltura(); };

/* ------------------------------ memória da conversa ------------------------------ */

/** Quanto do contexto do modelo a conversa inteira ocuparia (estimativa). */
function usoDaMemoria() {
  const t = atual.mensagens.reduce((n, m) => n + tokensDe(m.content) + 8, tokensDe(atual.resumo || ''));
  return t / (cfg.contexto || 8192);
}
function atualizarMemoria(cortou = false) {
  const uso = usoDaMemoria();
  $('avisoMemoria').hidden = !(cortou || uso > 0.6) || estado.gerando;
}
$('resumirConversa').onclick = async () => {
  if (estado.gerando) return;
  const btn = $('resumirConversa');
  btn.disabled = true;
  btn.textContent = 'Resumindo…';
  estado.gerando = true;
  atualizarTopo();
  try {
    await garantirModelo();
    const resumo = await resumirConversa(atual.mensagens, atual.resumo);
    if (!resumo) throw new Error('O modelo não conseguiu resumir. Tente de novo.');
    const antiga = atual;
    atual = conv.nova(cfg.modelo);
    atual.resumo = resumo;
    atual.titulo = `${antiga.titulo.replace(/ \(cont\.\)$/, '')} (cont.)`;
    aviso('Conversa resumida: continue daqui');
  } catch (e) {
    aviso(e.message, 5000);
  } finally {
    estado.gerando = false;
    btn.disabled = false;
    btn.textContent = 'Resumir e continuar';
    atualizarTopo();
    redesenhar();
  }
};

// botão "ir para o fim" quando a conversa está rolada para cima
$('conversa').addEventListener('scroll', () => {
  const c = $('conversa');
  $('btnFim').hidden = c.scrollHeight - c.scrollTop - c.clientHeight < 300;
});
$('btnFim').onclick = () => { $('conversa').scrollTo({ top: $('conversa').scrollHeight, behavior: 'smooth' }); };

/* ------------------------------ cockpit (andamento do agente) ------------------------------ */

function criarCockpit(el) {
  const d = document.createElement('details');
  d.className = 'cockpit';
  d.open = true;
  d.innerHTML = `<summary><span class="resumo-cockpit">Entendendo o pedido…</span>${ICONES.seta}</summary><ol class="passos"></ol>`;
  el.prepend(d);
  const lista = d.querySelector('.passos');
  const resumo = d.querySelector('.resumo-cockpit');
  const passos = {};
  const paginas = new Map();
  let ler = null;
  const passo = (id, titulo) => {
    Object.values(passos).forEach((p) => { if (p.classList.contains('ativo')) { p.classList.remove('ativo'); p.classList.add('feito'); } });
    const li = document.createElement('li');
    li.className = 'passo ativo';
    li.innerHTML = `<span class="marca-passo"></span><div><div class="titulo-passo">${titulo}</div><div class="etiquetas"></div></div>`;
    lista.append(li);
    passos[id] = li;
    resumo.textContent = titulo;
    rolar();
    return li.querySelector('.etiquetas');
  };
  const etiqueta = (onde, texto, classe = '') => {
    const s = document.createElement('span');
    s.className = `etiqueta ${classe}`;
    s.textContent = texto;
    onde.append(s);
    return s;
  };
  return {
    etapa(nome, dados = {}) {
      if (nome === 'entender') {
        const e = passo('entender', 'Entendendo o pedido');
        const rotulo = { novidade: 'novidade', produto: 'escolha de produto', guia: 'guia/dicas', explicacao: 'explicação' }[dados.tipo];
        if (rotulo) etiqueta(e, rotulo);
      }
      if (nome === 'buscar') {
        const segunda = !!passos.conferir;
        const e = passo(`buscar${segunda ? '2' : ''}`, segunda ? 'Buscando o que faltou' : `Buscando na web (${dados.consultas.length})`);
        dados.consultas.forEach((q) => etiqueta(e, `“${q}”`));
      }
      if (nome === 'trechos') passo(`trechos${passos.conferir ? '2' : ''}`, `Escolhendo os trechos pelo sentido (${dados.modelo})`);
      if (nome === 'conferir') passo('conferir', 'Conferindo se as fontes respondem');
      if (nome === 'ler') {
        ler = passo(`ler${passos.conferir ? '2' : ''}`, `Lendo ${dados.paginas.length} páginas`);
        dados.paginas.forEach((p) => paginas.set(p.url, etiqueta(ler, p.site, 'lendo')));
      }
      if (nome === 'pagina') {
        if (dados.nova && ler) paginas.set(dados.url, etiqueta(ler, dados.site, 'lendo'));
        else { const s = paginas.get(dados.url); if (s) s.className = `etiqueta ${dados.ok ? 'ok' : 'falhou'}`; }
      }
      if (nome === 'escrever') {
        const t = dados.semPesquisa ? 'Respondendo sem pesquisar' : dados.semResultados ? 'A busca não respondeu — usando o que o modelo sabe' : `Escrevendo com ${dados.fontes} ${dados.fontes === 1 ? 'fonte' : 'fontes'}`;
        passo('escrever', t);
      }
    },
    fim(segundos) {
      Object.values(passos).forEach((p) => { p.classList.remove('ativo'); p.classList.add('feito'); });
      resumo.textContent = `Concluído em ${segundos.toFixed(0)} s`;
      d.open = false;
    },
  };
}

/* ------------------------------ enviar ------------------------------ */

let ultimoCorte = false;
async function enviar(texto) {
  ultimoCorte = false;
  texto = String(texto || '').trim();
  if (!texto || estado.gerando) return;
  const falando = estado.perguntouFalando;
  estado.perguntouFalando = false;
  $('entrada').value = '';
  ajustarAltura();
  calar();
  fecharMenuModo();

  // reenvio de uma mensagem editada: o que vinha depois dela sai
  if (estado.editando != null) {
    atual.mensagens = atual.mensagens.slice(0, estado.editando);
    fimEdicao();
    desenharMensagens();
  }
  $('avisoMemoria').hidden = true;
  if (!atual.mensagens.length && !atual.resumo) $('conversa').innerHTML = '';
  desenharUsuario(texto, atual.mensagens.length);
  rolar(true);

  const el = document.createElement('div');
  el.className = 'msg assistente';
  el.innerHTML = '<div class="resposta cursor"></div>';
  $('conversa').append(el);
  const caixa = el.querySelector('.resposta');
  const cockpit = criarCockpit(el);

  estado.gerando = true;
  $('btnEnviar').classList.add('gerando');
  atualizarTopo();
  const inicio = performance.now();
  let parcial = '';
  let quadro = 0;
  try {
    await garantirModelo();
    atual.modelo = cfg.modelo;
    const r = await responder(texto, atual.mensagens, { modo: cfg.modo, profundidade: cfg.profundidade, contexto: cfg.contexto, resumo: atual.resumo || '' }, {
      etapa: (n, d) => cockpit.etapa(n, d),
      texto: (t) => {
        parcial = t;
        if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; caixa.innerHTML = md(parcial); rolar(); });
      },
    });
    const seg = (performance.now() - inicio) / 1000;
    cockpit.fim(seg);
    registrarVelocidade(motor.modeloCarregado(), r.porSegundo);
    ultimoCorte = !!r.uso?.cortou;
    const final = r.texto?.trim() || parcial.trim() || '(sem resposta)';
    const nomeModelo = modeloAtual()?.nome || '';
    const info = `${nomeModelo}${r.porSegundo ? ` · ${r.porSegundo.toFixed(1)} tok/s` : ''} · ${seg.toFixed(0)} s${r.uso?.tokens ? ` · memória ${Math.min(99, Math.round((r.uso.tokens / cfg.contexto) * 100))}%` : ''}`;
    const resposta = { role: 'assistant', content: final, fontes: r.fontes, info };
    atual.mensagens.push({ role: 'user', content: texto }, resposta);
    await conv.salvar(atual).catch((e) => console.warn('[conversas]', e));
    cancelAnimationFrame(quadro);
    caixa.classList.remove('cursor');
    caixa.innerHTML = md(final, r.fontes);
    if (r.fontes?.length) el.append(cartoesFontes(r.fontes));
    el.append(barraAcoes(resposta));
    rolar();
    if (cfg.lerRespostas === 'sempre' || (cfg.lerRespostas === 'voz' && falando)) falar(final, { velocidade: cfg.velocidadeVoz, resumo: true }).catch(() => {});
  } catch (e) {
    console.error(e);
    caixa.classList.remove('cursor');
    caixa.innerHTML = `<p class="erro">${esc(e.message || String(e))}</p>`;
    cockpit.fim((performance.now() - inicio) / 1000);
  } finally {
    estado.gerando = false;
    $('btnEnviar').classList.remove('gerando');
    atualizarTopo();
    atualizarMemoria(ultimoCorte);
  }
}

/* ------------------------------ conversas ------------------------------ */

function novaConversa() {
  if (estado.gerando) return aviso('Espere a resposta terminar.');
  calar();
  atual = conv.nova(cfg.modelo);
  redesenhar();
}

async function abrirConversa(id) {
  if (estado.gerando) return aviso('Espere a resposta terminar.');
  const c = await conv.abrir(id);
  if (!c) return;
  calar();
  atual = c;
  // a conversa volta com o modelo que ela usou (se ainda estiver baixado)
  const m = acharModelo(c.modelo);
  if (m && m.id !== cfg.modelo && (await motor.baixado(m))) {
    cfg.modelo = m.id;
    salvarCfg();
    atualizarTopo();
    aviso(`Usando ${m.nome}, o modelo desta conversa`);
  }
  redesenhar();
}

/* ------------------------------ compositor ------------------------------ */

const entrada = $('entrada');
function ajustarAltura() {
  entrada.style.height = 'auto';
  entrada.style.height = `${Math.min(entrada.scrollHeight, 160)}px`;
}
entrada.addEventListener('input', ajustarAltura);
entrada.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(entrada.value); }
});
$('btnEnviar').onclick = () => (estado.gerando ? motor.parar() : enviar(entrada.value));

$('btnMic').onclick = async () => {
  const btn = $('btnMic');
  if (estaOuvindo()) { await pararDeOuvir(); return; }
  calar();
  const antes = entrada.value.trim();
  const marcar = (on) => { btn.classList.toggle('ouvindo', on); $('orbe').classList.toggle('ouvindo', on); };
  marcar(true);
  try {
    await ouvir({
      aoParcial: (t) => { entrada.value = antes ? `${antes} ${t}` : t; ajustarAltura(); },
      aoFim: (t) => {
        marcar(false);
        if (t) { entrada.value = antes ? `${antes} ${t}` : t; ajustarAltura(); }
        if (cfg.enviarAoFalar && entrada.value.trim() && !estado.gerando) { estado.perguntouFalando = true; enviar(entrada.value); }
      },
      aoErro: (e) => { marcar(false); aviso(e.message); },
    });
  } catch (e) {
    marcar(false);
    aviso(e.message, 4000);
  }
};

$('btnNova').onclick = novaConversa;
$('btnAjustes').onclick = () => abrirAjustes();
$('chipModelo').onclick = abrirSeletor;

/* ------------------------------ ligações entre as partes ------------------------------ */

configurarAjustes({
  trocarModelo,
  prepararSearxng,
  limparConversas: async () => { await conv.apagarTodas(); novaConversa(); },
});
configurarSeletor(trocarModelo);
configurarGaveta({ abrirConversa, novaConversa, atualId: () => atual.id });

ouvirEvento('modelo', atualizarTopo);
ouvirEvento('ajustes', (campo) => { if (['modo', 'profundidade'].includes(campo)) atualizarModo(); });
ouvirEvento('searxng', atualizarModo);
ouvirEvento('baixou', (id) => {
  // primeiro modelo baixado: já fica em uso e carrega
  if (!cfg.modelo || cfg.modelo === id) trocarModelo(id);
  else if (!atual.mensagens.length) boasVindas();
});

// voltar do Android: fecha folha/gaveta; no chat, para a fala/geração; senão minimiza
if (motor.nativo) {
  App.addListener('backButton', () => {
    if (folhaAberta()) return voltarFolha();
    if (gavetaAberta()) return fecharGaveta();
    if (estaOuvindo()) return pararDeOuvir();
    if (estado.gerando) return motor.parar();
    App.minimizeApp();
  });
}

// ao voltar para o app (ex.: vindo do Termux): confere o SearXNG e atualiza o painel
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || cfg.searxng === 'off') return;
  prepararSearxng({ iniciarSeParado: false }).then(atualizarPainelSearxng);
});
window.addEventListener('beforeunload', () => calar());

/* ------------------------------ início ------------------------------ */

(async () => {
  aplicarAparencia();
  atualizarModo();
  atualizarTopo();
  await conv.iniciarConversas().catch((e) => console.warn('[conversas]', e));
  // abre a conversa mais recente se ela for de hoje; senão começa uma nova
  const recente = conv.lista()[0];
  if (recente && Date.now() - recente.atualizada < 6 * 3600e3) await abrirConversa(recente.id);
  else redesenhar();
  dl.retomar();
  await aparelho();
  if (!cfg.introVista) abrirPrimeirosPassos();
  if (cfg.searxng !== 'off') prepararSearxng();
  // a pesquisa melhorada (se baixada) já fica pronta para a primeira pergunta
  embeddings.preCarregar().catch((e) => console.warn('[embeddings]', e));
  // carrega o modelo em segundo plano para a primeira pergunta não esperar
  const m = modeloAtual();
  if (m && (await motor.baixado(m))) garantirModelo().catch((e) => aviso(e.message));
})();

export { abrirGaveta };
