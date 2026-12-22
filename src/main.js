/**
 * AuGPT Android — o chat. Pesquisa na web + voz + modelo local.
 * Ajustes, seletor de modelo e gaveta de conversas ficam em src/ui/.
 */
import { App } from '@capacitor/app';
import { $, cfg, salvarCfg, estado, modeloAtual, acharModelo, aviso, ICONES, ouvir as ouvirEvento, avisar, registrarVelocidade, geracaoDe } from './estado.js';
import * as motor from './motor.js';
import { responder, PROFUNDIDADE, resumirConversa, tokensDe, transcrever } from './agente.js';
import { ouvir, pararDeOuvir, estaOuvindo, falar, calar, pedirMicrofone, ouvirFrase, pararFrase } from './voz.js';
import { md, esc } from './md.js';
import { usarSearxng, testarSearxng } from './pesquisa.js';
import * as sx from './searxng.js';
import * as conv from './conversas.js';
import * as dl from './downloads.js';
import * as embeddings from './embeddings.js';
import { aparelho, avaliar, recomendar } from './aparelho.js';
import { todosModelos } from './estado.js';
import { abrirManga, configurarManga, leitorAberto, fecharLeitor } from './ui/manga.js';
import { folhaAberta, voltarFolha, fecharFolha, abrirFolha } from './ui/folha.js';
import { abrirAjustes, configurarAjustes, aplicarAparencia, atualizarPainelSearxng } from './ui/ajustes.js';
import { abrirSeletor, configurarSeletor } from './ui/seletor.js';
import { abrirGaveta, fecharGaveta, gavetaAberta, configurarGaveta } from './ui/gaveta.js';
import { abrirPrimeirosPassos } from './ui/primeiros.js';
import * as anexos from './anexos.js';
import { Capacitor } from '@capacitor/core';
import { Nativo } from './nativo.js';
import * as acoes from './acoes.js';
import * as registro from './registro.js';
import * as pipo from './pipo.js';
import * as rotinas from './rotinas.js';
import * as notasMod from './notas.js';
import { abrirNotas } from './ui/notas.js';
import { abrirRecebido } from './ui/recebido.js';
import { abrirTradutor, configurarTradutor } from './ui/tradutor.js';
import { abrirGaleria, resultadosGaleria, videoAbertoAgora, fecharVideo } from './ui/galeria.js';
import * as emb2 from './emb2.js';
import { faltando as faltandoEtapa } from './etapas.js';
import * as aprofundar from './aprofundar.js';
import * as jarvis from './jarvis.js';
import { criarFalaContinua, som, entenderResposta, ORDINAIS, pedidoPessoal, semPalavraDeAtivacao, comecoFalado } from './conversaVoz.js';
import * as memoria from './memoria.js';
import * as ferramentas from './ferramentas.js';
import { aparelho as infoAparelho } from './aparelho.js';
import * as bib from './biblioteca.js';
import { abrirBiblioteca, atualizarBotaoBiblioteca, abrirMenuBiblioteca } from './ui/biblioteca.js';
import { abrirAtualizacao, verificarAoAbrir } from './ui/atualizacao.js';
import { Sistema, nativo as sistemaNativo, arquivoComoFile } from './sistema.js';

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
  b.title = p ? p[2] : `Pesquisa ${cfg.modo} · ${PROFUNDIDADE[cfg.profundidade].nome}`;
  atualizarPensarEBib();
}

/* ------------------------------ Think (pensar antes de responder) ------------------------------ */

function atualizarPensarEBib() { atualizarPensar(); atualizarBotaoBiblioteca(); }
function atualizarPensar() {
  const b = $('btnPensar');
  b.innerHTML = `${ICONES.lampada}Think`;
  b.classList.toggle('ligada', !!cfg.pensar);
  b.setAttribute('aria-pressed', cfg.pensar ? 'true' : 'false');
}
$('btnBiblioteca').onclick = (e) => { e.stopPropagation(); fecharMenuModo(); abrirMenuBiblioteca(); };
document.addEventListener('click', (e) => { if (!e.target.closest('#menuBiblioteca') && !e.target.closest('#btnBiblioteca')) $('menuBiblioteca').hidden = true; });
ouvirEvento('biblioteca', () => atualizarBotaoBiblioteca());
$('verAtualizacao').onclick = () => { $('avisoAtualizacao').hidden = true; abrirAtualizacao(); };
$('fecharAtualizacao').onclick = () => { $('avisoAtualizacao').hidden = true; };
$('gavetaBiblioteca').onclick = () => { fecharGaveta(); abrirBiblioteca(); };
if (!sistemaNativo) window.__augptTeste = { receberCompartilhado: (d) => receberCompartilhado(d) };
estado.enviarPedido = (pedido) => { if (estado.gerando) return aviso('Espere a resposta atual terminar'); entrada.value = ''; enviar(pedido); };
configurarTradutor({ aoIA: (pedido) => { if (estado.gerando) return aviso('Espere a resposta atual terminar'); entrada.value = ''; enviar(pedido); } });
window.addEventListener('augpt-abrir-conversa', (e) => abrirConversa(e.detail));
/* navegação de baixo: Chat · Notas · Biblioteca · Explorar */
const nav = $('navInferior');
const marcarNav = (qual) => nav.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('sel', b.dataset.nav === qual));
nav.onclick = (e) => {
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  const q = b.dataset.nav;
  if (q === 'chat') { if (folhaAberta()) fecharFolha(); if (gavetaAberta()) fecharGaveta(); return marcarNav('chat'); }
  if (q === 'notas') abrirNotas();
  if (q === 'biblioteca') abrirBiblioteca();
  if (q === 'explorar') abrirExplorar();
  marcarNav(q);
};
window.addEventListener('augpt-folha', (e) => { if (!e.detail) marcarNav('chat'); });
// teclado aberto: esconde a navegação para sobrar espaço
$('entrada').addEventListener('focus', () => document.body.classList.add('digitando'));
$('entrada').addEventListener('blur', () => setTimeout(() => document.body.classList.remove('digitando'), 120));

/** Explorar: as outras ferramentas do AuGPT numa grade. */
function abrirExplorar() {
  const itens = [
    ['manga', 'Mangá', 'balao', 'b-rosa', () => abrirManga()],
    ['galeria', 'Fotos', 'imagem', 'b-azul', () => abrirGaleria('fotos')],
    ['momentos', 'Momentos', 'filme', 'b-verde', () => abrirGaleria('videos')],
    ['tradutor', 'Tradutor', 'idioma', 'b-roxo', () => abrirTradutor()],
    ['rotinas', 'Rotinas', 'raio', 'b-ouro', () => abrirAjustes('rotinas')],
    ['memoria', 'Memória', 'lampada', 'b-ambar', () => abrirAjustes('memoria')],
    ['conversas', 'Conversas', 'conversa', 'b-ciano', () => { fecharFolha(); abrirGaveta(); }],
    ['digitalizar', 'Digitalizar', 'digitalizar', 'b-laranja', () => { fecharFolha(); digitalizarDocumento(); }],
    ['reuniao', 'Gravar reunião', 'reuniao', 'b-azul', () => { fecharFolha(); gravarReuniao(); }],
  ];
  abrirFolha({
    titulo: 'Explorar',
    desenhar(el) {
      el.innerHTML = `<div class="recursos explorar-grade">${itens.map(([id, nome, ic, cor]) => `<button class="recurso" data-ex="${id}" type="button"><span class="badge ${cor}">${ICONES[ic] || ''}</span><b>${nome}</b></button>`).join('')}</div>`;
      el.onclick = (e) => { const b = e.target.closest('[data-ex]'); if (b) itens.find((x) => x[0] === b.dataset.ex)[4](); };
    },
  });
}

// foto escolhida na Busca de mídia → anexo no chat
window.addEventListener('augpt-anexar-foto', async (ev) => {
  try {
    const c = await ferramentas.Ferramentas.galeriaCopiar({ id: ev.detail.id });
    if (folhaAberta()) fecharFolha();
    pendentes.push(await anexos.preparar(await arquivoComoFile(c.caminho, c.nome, 'image/jpeg')));
    desenharAnexos();
    aviso('Foto anexada: escreva o que quer saber');
    entrada.focus();
  } catch (e) { aviso(e.message, 4000); }
});
emb2.retomar();
configurarManga({ garantirModelo: () => garantirModelo(), nomeModelo: () => modeloAtual()?.nome || '' });
$('gavetaNotas').onclick = () => { fecharGaveta(); abrirNotas(); };

$('btnPensar').onclick = () => {
  cfg.pensar = !cfg.pensar;
  salvarCfg();
  atualizarPensar();
  const m = modeloAtual();
  if (!cfg.pensar) return aviso('Think desligado: respostas mais rápidas');
  aviso(motor.jeitoDePensar(m) === 'nativo'
    ? 'Think ligado: o modelo raciocina antes de responder (mais lento, costuma acertar mais)'
    : `Think ligado: o ${m?.nome || 'modelo'} não tem modo de pensar próprio, então o AuGPT pede o raciocínio passo a passo`, 4500);
};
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

estado.garantirModelo = () => garantirModelo(); // a Biblioteca usa para escrever descrições
let carregadoSoTexto = null; // id do modelo carregado só com texto (reforço): para fotos/áudio precisa recarregar
/** soTexto: sem visão e áudio (o reforço carrega mais rápido e o MTP sobe; antes a visão derrubava o MTP e custava ~30 s). */
async function garantirModelo(outro = null, { soTexto = false } = {}) {
  const m = outro || modeloAtual();
  if (!m) { abrirSeletor(); throw new Error('Escolha um modelo para começar.'); }
  if (!(await motor.baixado(m))) { abrirAjustes('modelos'); throw new Error(`O ${m.nome} ainda não foi baixado.`); }
  if (motor.modeloCarregado() === m.id && (soTexto || carregadoSoTexto !== m.id)) return;
  estado.carregando = true;
  atualizarTopo();
  try {
    carregadoSoTexto = soTexto ? m.id : null;
    await motor.carregar(m, { threads: cfg.threads, contexto: cfg.contexto, gpu: cfg.gpu, mtp: cfg.mtp, visao: !soTexto && cfg.visao !== false, detalheImagem: cfg.detalheImagem || 1120, audio: !soTexto && cfg.ouvirAudio !== false, forcar: motor.modeloCarregado() === m.id });
  } finally {
    estado.carregando = false;
    atualizarTopo();
  }
}

/**
 * Garante a parte de áudio do Gemma 4. Se ela não subiu (falta de memória, MTP junto…), libera os outros
 * modelos do celular (embeddings, MobileCLIP, voz) e recarrega uma vez só com o áudio, sem MTP.
 */
async function garantirAudio(m) {
  if (cfg.ouvirAudio === false) throw new Error('A parte de áudio está desligada em Ajustes → Voz e áudio.');
  await garantirModelo(m);
  if (motor.audioCarregado()) return;
  aviso('Preparando a parte de áudio do Gemma 4…', 3000);
  await Promise.allSettled([embeddings.liberar?.(), Nativo.clipLiberar?.(), Nativo.supertonicLiberar?.()]);
  estado.carregando = true;
  atualizarTopo();
  try {
    await motor.carregar(m, { threads: cfg.threads, contexto: cfg.contexto, gpu: cfg.gpu, mtp: 'desligado', visao: cfg.visao !== false, detalheImagem: cfg.detalheImagem || 1120, audio: true, forcar: true });
  } finally {
    estado.carregando = false;
    atualizarTopo();
  }
  if (!motor.audioCarregado()) {
    const det = motor.erroAudio();
    throw new Error(`A parte de áudio do Gemma 4 não iniciou${det ? ` (${det.slice(0, 160)})` : ''}.`);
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
  // enquanto esperava, uma mensagem já foi enviada (ex.: rotina, widget): não cobre a conversa
  if (atual.mensagens.length || estado.gerando) return;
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
  const h = new Date().getHours();
  const saudacao = h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const vePorFoto = !!m?.visao;
  // próximo lembrete de hoje/amanhã (a tela inicial mostra o que importa agora)
  const prox = (await notasMod.pendentes().catch(() => [])).find((n) => n.lembrete?.quando && n.lembrete.quando - Date.now() < 36 * 3600e3);
  if (atual.mensagens.length || estado.gerando) return; // começou uma conversa enquanto lia as notas
  c.innerHTML = `<div class="inicio">
    <div class="inicio-horizonte" aria-hidden="true"></div>
    <div class="inicio-topo">
      <div class="orbe orbe-grande"><i></i></div>
      <p class="inicio-ola">${saudacao}</p>
      <h1><span>O que vamos</span> fazer hoje?</h1>
    </div>
    ${prox ? `<button class="inicio-lembrete" data-recurso="notas" type="button"><span class="badge b-ambar">${ICONES.sino}</span><span><small>Próximo lembrete</small><b>${esc(prox.titulo || prox.texto || 'Lembrete')}</b></span><em>${esc(notasMod.quandoTexto(prox.lembrete.quando))}</em></button>` : ''}
    <div class="recursos">${RECURSOS_INICIO.map(([id, titulo, sub, ic, cor]) => {
      const off = id === 'foto' && !vePorFoto;
      return `<button class="recurso ${off ? 'apagado' : ''}" data-recurso="${id}" type="button">
        <span class="badge ${cor}">${ICONES[ic] || ''}</span>
        <b>${titulo}</b><small>${off ? 'Escolha um modelo que vê imagens' : sub}</small>
      </button>`;
    }).join('')}</div>
    <p class="inicio-secao">Experimente</p>
    <div class="sugestoes">${ideiasDoMomento(h).map((i) => `<button class="sugestao" type="button">${ICONES.faisca}<span>${esc(i)}</span></button>`).join('')}</div>
  </div>`;
  c.querySelectorAll('.sugestao').forEach((b) => (b.onclick = () => enviar(b.textContent)));
  c.querySelectorAll('[data-recurso]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); usarRecurso(b.dataset.recurso); }));
}

// 4 atalhos que valem a tela inicial; o resto fica na barra de baixo (Notas, Biblioteca) e no Explorar
const RECURSOS_INICIO = [
  ['pesquisa', 'Pesquisar', 'Na web, com fontes', 'lupa', 'b-ouro'],
  ['voz', 'Conversar por voz', 'Fale e ouça a resposta', 'onda', 'b-roxo'],
  ['foto', 'Foto', 'Tire uma foto e pergunte', 'camera', 'b-rosa'],
  ['celular', 'No celular', 'Alarmes, lembretes, mensagens', 'app', 'b-ciano'],
];

/** Sugestões que mudam com a hora do dia e mostram o que o app sabe fazer. */
function ideiasDoMomento(h) {
  const hora = h < 11 ? ['Como está o tempo hoje?', 'O que eu tenho para hoje?', 'Quais as notícias de hoje?']
    : h < 18 ? ['Resume esse vídeo do YouTube: (cole o link)', 'Me lembra todo dia 19 de pagar a fatura', 'Compara dois celulares até 2 mil reais']
      : ['Me acorda amanhã às 7h', 'Sugere um filme para hoje à noite', 'O que eu perdi nas notificações?'];
  const descobrir = ['Acha a foto do recibo do mercado', 'Onde eu mudo o tema do app?', 'Melhores fones para jogar PUBG no PC', 'Me explica como funciona o DLSS 4'];
  return [...hora, descobrir[new Date().getDate() % descobrir.length]];
}

function usarRecurso(id) {
  const foco = (texto, dica) => { const e = $('entrada'); if (texto != null) e.value = texto; if (dica) e.placeholder = dica; ajustarAltura(); e.focus(); };
  const anexar = (tipo) => $('menuAnexo').querySelector(`[data-anexo="${tipo}"]`)?.click();
  if (id === 'pesquisa') {
    if (cfg.modo === 'nunca' || cfg.modo === 'auto') { cfg.modo = 'sempre'; salvarCfg(); atualizarModo(); aviso('Pesquisa ligada: toda pergunta busca na web'); }
    return foco(null, 'O que você quer pesquisar?');
  }
  if (id === 'foto') return anexar('camera');
  if (id === 'arquivo') return anexar('arquivo');
  if (id === 'audio') return anexar('gravar');
  if (id === 'voz') return modoVoz.abrir();
  if (id === 'biblioteca') return abrirBiblioteca();
  if (id === 'celular') return foco('Me lembra de ', 'Ex.: me acorda às 6h, marca reunião amanhã às 10h…');
  if (id === 'notas') return abrirNotas();
}

function desenharUsuario(texto, indice) {
  const el = document.createElement('div');
  el.className = 'msg usuario';
  const m = atual.mensagens[indice];
  const lista = m?.anexos || anexosDoEnvio || [];
  const extras = lista.length
    ? `<div class="anexos-msg">${lista.map((a) => (a.tipo === 'imagem'
      ? `<img src="${a.miniatura}" alt="${esc(a.nome)}">`
      : a.tipo === 'audio'
        ? `<div class="audio-msg">${ICONES.onda}<span>${esc(a.nome)} · ${esc(a.duracaoTxt || '')}</span>${a.uri ? `<audio controls preload="none" src="${esc(motor.nativo ? Capacitor.convertFileSrc(a.uri) : a.uri)}"></audio>` : ''}</div>`
        : `<span class="chip-arquivo">${ICONES.arquivo}${esc(a.nome)}</span>`)).join('')}</div>`
    : '';
  el.innerHTML = `<button class="icone editar" type="button" aria-label="Editar">${ICONES.lapis}</button><div class="coluna-usuario">${extras}${texto ? `<div class="balao">${esc(texto)}</div>` : ''}</div>`;
  el.querySelector('.editar').onclick = () => comecarEdicao(indice);
  $('conversa').append(el);
  return el;
}

function cartoesFontes(fontes) {
  const d = document.createElement('div');
  d.className = 'fontes';
  d.innerHTML = fontes
    .map((f) => (f.url
      ? `<a class="fonte" href="${esc(f.url)}" target="_blank" rel="noopener"><b>${f.n}</b><span class="site">${esc(f.site)}</span><span class="tit">${esc(f.titulo)}</span></a>`
      : `<div class="fonte"><b>${f.n}</b><span class="site">${ICONES.arquivo} ${esc(f.site)}</span><span class="tit">${esc(f.titulo)}</span></div>`))
    .join('');
  return d;
}

/** A resposta sugeriu criar um lembrete ("Quer que eu crie um lembrete para a reunião de sexta?")? */
function sugestaoLembrete(t) {
  const x = /crie (um )?lembrete (para|de|sobre) ([^?\n]{4,140})\?/i.exec(String(t || ''));
  return x ? x[3].trim() : '';
}

function barraAcoes(m) {
  const d = document.createElement('div');
  d.className = 'acoes';
  const ultima = atual.mensagens[atual.mensagens.length - 1] === m;
  d.innerHTML = `<button class="icone" data-a="falar" aria-label="Ler em voz alta">${ICONES.falar}</button>
    <button class="icone" data-a="copiar" aria-label="Copiar">${ICONES.copiar}</button>
    <button class="icone" data-a="compartilhar" aria-label="Compartilhar">${ICONES.compartilhar}</button>
    ${ultima ? `<button class="icone" data-a="refazer" aria-label="Refazer">${ICONES.refazer}</button>` : ''}
    <span class="info">${m.info ? esc(m.info) : ''}</span>
    ${ultima && sugestaoLembrete(m.content) ? `<button class="chip-sugestao" data-a="sugestao" type="button">⏰ Criar lembrete</button>` : ''}`;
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
    if (a === 'sugestao' && !estado.gerando) { e.target.closest('[data-a]').remove(); enviar(`Sim, crie um lembrete para ${sugestaoLembrete(m.content)}`); }
    if (a === 'compartilhar') compartilharResposta(m);
    if (a === 'refazer' && !estado.gerando) {
      const anterior = atual.mensagens[atual.mensagens.length - 2];
      atual.mensagens = atual.mensagens.slice(0, -2);
      redesenhar();
      if (anterior) {
        pendentes = (anterior.anexos || []).filter((a) => a.tipo === 'imagem');
        enviar(anterior.content);
      }
    }
  };
  return d;
}

function blocoPensamento(texto, aberto = false) {
  const d = document.createElement('details');
  d.className = 'pensamento';
  d.open = aberto;
  d.innerHTML = `<summary>${ICONES.lampada}<span>Pensamento</span>${ICONES.seta}</summary><div class="texto-pensamento"></div>`;
  d.querySelector('.texto-pensamento').textContent = texto;
  return d;
}

/* ------------------------------ cartão de ação no celular ------------------------------ */

const ICONE_ACAO = {
  alarme: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M5 3 2 6M19 3l3 3"/></svg>',
  timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 13V9M10 2h4"/></svg>',
  agenda: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  mensagem: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  telefone: '<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
  mapa: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  musica: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
  app: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg>',
  nota: '<svg viewBox="0 0 24 24"><path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4M8 12h8M8 16h6"/></svg>',
  memoria: '<svg viewBox="0 0 24 24"><path d="M12 4a6 6 0 0 0-6 6c0 2 1 3.5 2 4.5V18h8v-3.5c1-1 2-2.5 2-4.5a6 6 0 0 0-6-6z"/><path d="M9 21h6"/></svg>',
  lanterna: '<svg viewBox="0 0 24 24"><path d="M8 2h8v5l-2 3v11h-4V10L8 7z"/><path d="M12 13v2"/></svg>',
  som: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/></svg>',
  ajustes: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/></svg>',
};

/** Cartão da ação: mostra o que vai ser feito; só faz depois do "Confirmar". */
function cartaoAcao(m) {
  const a = m.acao;
  const d = document.createElement('div');
  d.className = 'cartao-acao';
  const salvar = () => conv.salvar(atual).catch(() => {});

  if (a.tipo === 'contatos') {
    d.innerHTML = a.contatos.map((c, ci) => `<div class="contato"><b>${esc(c.nome)}</b>${c.numeros.map((n, ni) => `
      <div class="numero"><span>${esc(n.numero)} <small>${esc(n.tipo || '')}</small></span>
        <button class="botao pequeno secundario" data-c="${ci}" data-n="${ni}" data-faz="ligar" type="button">Ligar</button>
        <button class="botao pequeno secundario" data-c="${ci}" data-n="${ni}" data-faz="whatsapp" type="button">WhatsApp</button></div>`).join('')}</div>`).join('');
    d.onclick = async (e) => {
      const b = e.target.closest('[data-faz]');
      if (!b) return;
      const n = a.contatos[b.dataset.c].numeros[b.dataset.n].numero;
      try {
        await acoes.executar(b.dataset.faz === 'ligar' ? { tipo: 'ligar', numero: n } : { tipo: 'whatsapp', numero: n.replace(/\D/g, '').replace(/^(?!55)(\d{10,11})$/, '55$1'), texto: '' });
      } catch (er) { aviso(er.message, 4000); }
    };
    return d;
  }

  if (a.tipo === 'galeria') {
    d.classList.add('cartao-galeria');
    resultadosGaleria(d, a.busca, {
      anexar: async (foto) => {
        try {
          const c = await ferramentas.Ferramentas.galeriaCopiar({ id: foto.id });
          pendentes.push(await anexos.preparar(await arquivoComoFile(c.caminho, c.nome, 'image/jpeg')));
          desenharAnexos();
          aviso('Foto anexada: escreva o que quer saber');
          entrada.focus();
        } catch (e) { aviso(e.message, 4000); }
      },
    });
    return d;
  }
  if (a.tipo === 'memoria') {
    const antigos = (a.antigos || []).filter((x) => !a.resolvido);
    d.innerHTML = `<div class="acao-cab"><span class="acao-ic">${ICONE_ACAO.memoria}</span><b>${a.desfeito ? 'Não guardado' : 'Guardado na memória'}</b></div>
      <p class="acao-linha">“${esc(a.texto)}”</p>
      ${antigos.length && !a.desfeito ? `<p class="acao-aviso">Parecido com o que eu já sabia:</p>${antigos.map((x) => `<p class="acao-linha">“${esc(x.texto)}”</p>`).join('')}` : ''}
      ${a.desfeito ? '' : `<div class="botoes">${antigos.length ? '<button class="botao pequeno" data-m="substituir" type="button">Substituir o antigo</button><button class="botao pequeno secundario" data-m="manter" type="button">Manter os dois</button>' : ''}
      <button class="botao pequeno secundario" data-m="ver" type="button">Ver memória</button><button class="botao pequeno secundario" data-m="desfazer" type="button">Desfazer</button></div>`}`;
    d.onclick = async (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      if (b.dataset.m === 'ver') return abrirAjustes('memoria');
      if (b.dataset.m === 'desfazer') { await memoria.apagar(a.id); a.desfeito = true; }
      if (b.dataset.m === 'substituir') { for (const x of a.antigos || []) await memoria.apagar(x.id); a.resolvido = true; aviso('Substituído'); }
      if (b.dataset.m === 'manter') a.resolvido = true;
      conv.salvar(atual).catch(() => {});
      d.replaceWith(cartaoAcao(m));
    };
    return d;
  }
  if (a.tipo === 'esquecido' || a.tipo === 'abrirMemoria') {
    d.innerHTML = `<div class="botoes">${a.tipo === 'esquecido' ? '<button class="botao pequeno secundario" data-m="volta" type="button">Desfazer</button>' : ''}<button class="botao pequeno secundario" data-m="ver" type="button">Ver memória</button></div>`;
    d.onclick = async (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      if (b.dataset.m === 'ver') return abrirAjustes('memoria');
      await memoria.salvar({ texto: a.texto, origem: 'chat' });
      aviso('Lembrei de novo');
      b.remove();
    };
    return d;
  }
  if (a.tipo === 'conversas') {
    d.innerHTML = `<p class="acao-aviso">Conversas encontradas</p>${a.lista.map((c) => `<button class="item-exec" data-conv="${esc(c.id)}" type="button"><span class="txt"><b>${esc(c.titulo)}</b><small>${new Date(c.atualizada).toLocaleDateString('pt-BR')}</small></span>${ICONES.direita}</button>`).join('')}`;
    d.onclick = (e) => { const b = e.target.closest('[data-conv]'); if (b) abrirConversa(b.dataset.conv); };
    return d;
  }
  if (a.tipo === 'tarefas') {
    d.innerHTML = `<div class="acao-cab"><span class="acao-ic">${ICONE_ACAO.nota}</span><b>Tarefas da reunião</b></div>
      ${a.itens.map((t, i) => `<label class="tarefa-item"><input type="checkbox" data-i="${i}" ${a.salvas ? 'disabled' : 'checked'}><span>${esc(t.texto)}${t.quem ? ` <small>· ${esc(t.quem)}</small>` : ''}${t.data ? ` <small>· até ${esc(new Date(`${t.data}T${t.hora || '09:00'}`).toLocaleDateString('pt-BR'))}</small>` : ''}</span></label>`).join('')}
      ${a.salvas ? '<p class="acao-estado ok">Salvas em Notas ✓</p>' : '<div class="botoes"><button class="botao pequeno" data-t="salvar" type="button">Salvar as marcadas em Notas</button></div>'}`;
    d.querySelector('[data-t=salvar]')?.addEventListener('click', async () => {
      const marcadas = [...d.querySelectorAll('input[data-i]:checked')].map((c) => a.itens[Number(c.dataset.i)]);
      for (const t of marcadas) {
        const quando = t.data ? new Date(`${t.data}T${/^\d{1,2}:\d{2}$/.test(t.hora || '') ? t.hora : '09:00'}`).getTime() : 0;
        await notasMod.salvar({ texto: `${t.texto}${t.quem ? ` (${t.quem})` : ''}`, categoria: 'Trabalho', lembrete: quando > Date.now() ? { quando, repetir: 'nao' } : null, origem: 'chat' });
      }
      a.salvas = true;
      conv.salvar(atual).catch(() => {});
      aviso(`${marcadas.length} tarefa${marcadas.length === 1 ? '' : 's'} em Notas`);
      d.replaceWith(cartaoAcao(m));
    });
    return d;
  }
  if (a.tipo === 'permissaoNotif' || a.tipo === 'digitalizar' || a.tipo === 'traducao') {
    const rot = a.tipo === 'permissaoNotif' ? 'Liberar acesso às notificações' : a.tipo === 'digitalizar' ? 'Abrir o scanner' : 'Abrir no tradutor';
    d.innerHTML = `<div class="botoes"><button class="botao pequeno" type="button">${rot}</button>${a.tipo === 'traducao' ? '<button class="botao pequeno secundario" data-copiar type="button">Copiar</button>' : ''}</div>`;
    d.querySelector('.botao').onclick = () => {
      if (a.tipo === 'permissaoNotif') ferramentas.abrirPermissao('notificacoes');
      else if (a.tipo === 'digitalizar') digitalizarDocumento();
      else abrirTradutor(a.original, a.para);
    };
    d.querySelector('[data-copiar]')?.addEventListener('click', async () => {
      const t = String(m.content || '').replace(/\n\n— tradução offline.*$/s, '');
      await navigator.clipboard?.writeText(t).catch(() => {});
      aviso('Tradução copiada');
    });
    return d;
  }
  if (a.tipo === 'abrirNotas') {
    d.innerHTML = '<div class="botoes"><button class="botao pequeno secundario" type="button">Abrir notas</button></div>';
    d.querySelector('button').onclick = () => abrirNotas();
    return d;
  }
  // nota e lembrete: já salvos; dá para desfazer ou abrir
  if ((a.tipo === 'nota' || a.tipo === 'lembrete') && a.estado !== 'cancelado') {
    d.innerHTML = `<div class="acao-cab"><span class="acao-ic">${ICONE_ACAO[a.icone] || ICONE_ACAO.nota}</span><b>${esc(a.titulo)}</b></div>
      ${a.linhas.map((l) => `<p class="acao-linha">${esc(l)}</p>`).join('')}
      <div class="botoes"><button class="botao pequeno secundario" data-n="abrir" type="button">Abrir notas</button>
      <button class="botao pequeno secundario" data-n="desfazer" type="button">Desfazer</button></div>`;
    d.onclick = async (e) => {
      const b = e.target.closest('[data-n]');
      if (!b) return;
      if (b.dataset.n === 'abrir') return abrirNotas();
      if (a.notaId) await notasMod.apagar(a.notaId).catch(() => {});
      a.estado = 'cancelado';
      salvar();
      d.replaceWith(cartaoAcao(m));
    };
    return d;
  }
  const feito = a.estado === 'feito';
  const cancelado = a.estado === 'cancelado';
  const escolhas = a.escolhas || [];
  d.innerHTML = `
    <div class="acao-cab"><span class="acao-ic">${ICONE_ACAO[a.icone] || ICONE_ACAO.app}</span><b>${esc(a.titulo)}</b></div>
    ${a.editavel !== undefined && !feito && !cancelado ? `<textarea class="caixa-texto acao-texto" rows="3">${esc(a.editavel)}</textarea>` : ''}
    ${(a.editavel !== undefined && !feito && !cancelado ? a.linhas.slice(1) : a.linhas).map((l) => `<p class="acao-linha">${esc(l)}</p>`).join('')}
    ${escolhas.length > 1 && !feito && !cancelado ? `<div class="acao-escolhas">${escolhas.map((c, i) => `<label><input type="radio" name="esc${m.id || ''}${a.titulo.length}" value="${i}" ${i === (a.escolhido || 0) ? 'checked' : ''}> ${esc(c.nome)} · ${esc(c.numero)}${c.tipo ? ` <small>${esc(c.tipo)}</small>` : ''}</label>`).join('')}</div>` : ''}
    ${a.aviso ? `<p class="acao-aviso">${esc(a.aviso)}</p>` : ''}
    ${feito ? '<p class="acao-estado ok">Feito ✓</p>' : cancelado ? '<p class="acao-estado">Cancelado</p>' : `<div class="botoes">
      ${a.nativo ? '<button class="botao pequeno" data-a="ok" type="button">Confirmar</button>' : ''}
      <button class="botao pequeno secundario" data-a="nao" type="button">Cancelar</button>
      ${a.permissao ? '<button class="botao pequeno secundario" data-a="permissao" type="button">Permitir</button>' : /permissão/i.test(a.aviso || '') ? '<button class="botao pequeno secundario" data-a="ajustes" type="button">Permitir</button>' : ''}</div>`}`;
  d.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    if (b.dataset.a === 'ajustes') return abrirAjustes('integracoes');
    if (b.dataset.a === 'permissao') return ferramentas.abrirPermissao(a.permissao);
    if (b.dataset.a === 'nao') { a.estado = 'cancelado'; salvar(); d.replaceWith(cartaoAcao(m)); return; }
    const params = { ...a.nativo };
    const marcado = d.querySelector('.acao-escolhas input:checked');
    if (marcado) {
      const c = escolhas[Number(marcado.value)];
      a.escolhido = Number(marcado.value);
      params.numero = params.tipo === 'whatsapp' ? c.numero.replace(/\D/g, '').replace(/^(?!55)(\d{10,11})$/, '55$1') : c.numero;
    }
    const caixa = d.querySelector('.acao-texto');
    if (caixa) { params.texto = caixa.value; a.editavel = caixa.value; a.linhas[0] = `“${caixa.value}”`; }
    b.disabled = true;
    try {
      await acoes.executar(params);
      a.estado = 'feito';
      a.aviso = '';
      a.permissao = '';
      salvar();
      d.replaceWith(cartaoAcao(m));
    } catch (er) {
      b.disabled = false;
      aviso(er.message, 5000);
    }
  };
  return d;
}

/** "Comparado com": as possibilidades com a semelhança medida e as fotos de referência. */
function blocoIdentificacao(lista) {
  const d = document.createElement('details');
  d.className = 'identificacao';
  const comNota = lista.some((h) => h.nota != null);
  d.innerHTML = `<summary>${ICONES.imagem}<span>${comNota ? 'Como foi conferido' : 'Possibilidades consideradas'}</span>${ICONES.seta}</summary>
    ${lista.map((h) => `<div class="hipotese">
      <div class="hip-cab"><b>${esc(h.nome)}</b>${h.nota != null ? `<span class="hip-nota">${Math.round(h.nota * 100)}%</span>` : ''}</div>
      ${h.nota != null ? `<div class="hip-barra"><i style="width:${Math.max(2, Math.round(h.nota * 100))}%"></i></div>` : ''}
      ${h.miniaturas?.length ? `<div class="hip-fotos">${h.miniaturas.map((u, i) => `<a href="${esc(h.paginas?.[i] || u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></a>`).join('')}</div>` : ''}
    </div>`).join('')}`;
  return d;
}

/** Imagens da internet na resposta: uma faixa por item; tocar abre a imagem grande. */
function blocoImagensWeb(grupos) {
  const d = document.createElement('div');
  d.className = 'imagens-web';
  d.innerHTML = grupos.map((g, gi) => `<div class="img-grupo">${grupos.length > 1 ? `<p class="img-nome">${esc(g.nome)}</p>` : ''}
    <div class="img-faixa">${g.imagens.map((x, i) => `<button class="img-web" data-g="${gi}" data-i="${i}" type="button"><img src="${esc(x.miniatura)}" alt="${esc(x.titulo || '')}" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentElement.remove()"></button>`).join('')}</div></div>`).join('');
  d.onclick = (e) => {
    const b = e.target.closest('.img-web');
    if (!b) return;
    const x = grupos[Number(b.dataset.g)].imagens[Number(b.dataset.i)];
    verImagem(x);
  };
  return d;
}

/** Visualizador de uma imagem da internet: tela cheia, com o título e o link da página. */
function verImagem(x) {
  const v = document.createElement('div');
  v.className = 'visor-imagem';
  v.innerHTML = `<img src="${esc(x.miniatura)}" alt="" referrerpolicy="no-referrer">
    <div class="visor-rodape"><p>${esc(x.titulo || '')}</p>${x.pagina ? `<a class="botao pequeno secundario" href="${esc(x.pagina)}" target="_blank" rel="noopener">Abrir a página</a>` : ''}</div>`;
  v.onclick = (e) => { if (!e.target.closest('a')) v.remove(); };
  document.body.append(v);
}

function desenharResposta(m) {
  const el = document.createElement('div');
  el.className = 'msg assistente';
  el.innerHTML = `<div class="resposta">${md(m.content, m.fontes)}</div>`;
  if (m.pensamento) el.prepend(blocoPensamento(m.pensamento));
  if (m.imagensWeb?.length) el.querySelector('.resposta').after(blocoImagensWeb(m.imagensWeb));
  if (m.atalhos?.length) el.querySelector('.resposta').after(blocoAtalhos(m.atalhos));
  if (m.identificacao?.length) el.append(blocoIdentificacao(m.identificacao));
  if (m.transcricao && m.transcricao !== m.content) el.append(blocoTranscricao(m.transcricao));
  if (m.acao) el.append(cartaoAcao(m));
  if (m.fontes?.length) el.append(cartoesFontes(m.fontes));
  if (m.oferta && !m.oferta.usada && atual.mensagens.at(-1) === m) el.append(blocoOferta(m));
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
  desenharAnexos();
  atualizarMemoria();
  if (!atual.mensagens.length && !atual.resumo) { $('conversa').innerHTML = ''; return boasVindas(); }
  desenharMensagens();
  rolar(true);
}

/* ------------------------------ anexos ------------------------------ */

let pendentes = []; // anexos escolhidos para a próxima mensagem
let anexosDoEnvio = null; // os da mensagem sendo desenhada agora (ainda não está em atual.mensagens)

/**
 * Qual modelo responde uma mensagem com foto: o atual se ele vê imagens e o ajuste "melhor modelo para fotos" está
 * desligado; senão o maior modelo de visão já baixado. null se nenhum baixado vê imagens.
 */
async function modeloParaFotos() {
  const atualM = modeloAtual();
  const baixados = [];
  for (const x of todosModelos().filter((x) => x.visao)) if ((await motor.baixado(x)) > 0) baixados.push(x);
  if (!baixados.length) return null;
  if (atualM?.visao && cfg.visaoMaior === false) return atualM;
  baixados.sort((a, b) => b.gb - a.gb); // maior primeiro (E4B antes do E2B)
  return baixados[0];
}

/** Modelo que ouve áudio: o atual se ouve; senão o maior Gemma 4 baixado. */
async function modeloParaAudio() {
  const atualM = modeloAtual();
  if (atualM?.audio) return atualM;
  const baixados = [];
  for (const x of todosModelos().filter((x) => x.audio)) if ((await motor.baixado(x)) > 0) baixados.push(x);
  baixados.sort((a, b) => b.gb - a.gb);
  return baixados[0] || null;
}

function blocoTranscricao(texto) {
  const d = document.createElement('details');
  d.className = 'pensamento transcricao';
  d.innerHTML = `<summary>${ICONES.onda}<span>Transcrição</span>${ICONES.seta}</summary><div class="texto-pensamento"></div><button class="botao pequeno secundario" type="button">${ICONES.copiar} Copiar</button>`;
  d.querySelector('.texto-pensamento').textContent = texto;
  d.querySelector('button').onclick = async () => { await navigator.clipboard?.writeText(texto).catch(() => {}); aviso('Transcrição copiada'); };
  return d;
}

/** Um modelo que vê imagens, de preferência já baixado. */
async function modeloQueVe() {
  const lista = todosModelos().filter((x) => x.visao && x.id !== cfg.modelo);
  for (const x of lista) if ((await motor.baixado(x)) > 0) return x;
  return lista[0];
}

async function desenharAnexos() {
  const barra = $('anexosBarra');
  const docs = atual.documentos || [];
  if (!pendentes.length && !docs.length) { barra.hidden = true; barra.innerHTML = ''; return; }
  const m = modeloAtual();
  const temImagem = pendentes.some((a) => a.tipo === 'imagem');
  let alerta = '';
  if (temImagem && m && !m.visao) {
    const outro = await modeloQueVe();
    const baixado = outro && (await motor.baixado(outro)) > 0;
    alerta = `<div class="alerta-anexo">O ${esc(m.nome)} não vê imagens.${outro ? ` <button class="botao pequeno" id="usarVisao" type="button">${baixado ? `Usar ${esc(outro.nome)}` : `Baixar ${esc(outro.nome)}`}</button>` : ''}</div>`;
  }
  barra.innerHTML = `${docs.length ? `<div class="linha-anexos"><small>Nesta conversa:</small>${docs.map((d) => `<span class="chip-arquivo">${ICONES.arquivo}${esc(d.nome)}<small>${esc(anexos.tamanhoLegivel(d))}</small><button type="button" data-tirar-doc="${d.id}" aria-label="Tirar">×</button></span>`).join('')}</div>` : ''}
    ${pendentes.length ? `<div class="linha-anexos">${pendentes.map((a, i) => (a.tipo === 'imagem'
      ? `<span class="mini-imagem"><img src="${a.miniatura}" alt=""><button type="button" data-tirar="${i}" aria-label="Tirar">×</button></span>`
      : `<span class="chip-arquivo novo">${a.tipo === 'audio' ? ICONES.onda : ICONES.arquivo}${esc(a.nome)}<small>${esc(anexos.tamanhoLegivel(a))}</small><button type="button" data-tirar="${i}" aria-label="Tirar">×</button></span>`)).join('')}</div>` : ''}
    ${alerta}`;
  barra.hidden = false;
  $('usarVisao')?.addEventListener('click', async () => {
    const outro = await modeloQueVe();
    if (!outro) return;
    if ((await motor.baixado(outro)) > 0) trocarModelo(outro.id);
    else abrirAjustes('modelos');
  });
}
$('anexosBarra').onclick = async (e) => {
  const i = e.target.closest('[data-tirar]')?.dataset.tirar;
  if (i !== undefined) {
    const [a] = pendentes.splice(Number(i), 1);
    if (a) anexos.apagar(a);
    return desenharAnexos();
  }
  const id = e.target.closest('[data-tirar-doc]')?.dataset.tirarDoc;
  if (id) {
    atual.documentos = (atual.documentos || []).filter((d) => d.id !== id);
    if (atual.mensagens.length) await conv.salvar(atual).catch(() => {});
    aviso('Arquivo tirado da conversa');
    desenharAnexos();
  }
};
$('btnAnexo').onclick = (e) => {
  e.stopPropagation();
  fecharMenuModo();
  $('menuAnexo').hidden = !$('menuAnexo').hidden;
};
$('menuAnexo').onclick = async (e) => {
  const tipo = e.target.closest('[data-anexo]')?.dataset.anexo;
  if (!tipo) return;
  $('menuAnexo').hidden = true;
  if (tipo === 'colar') return colarAreaTransferencia();
  if (tipo === 'gravar') return gravarAnexo();
  if (tipo === 'digitalizar') return digitalizarDocumento();
  if (tipo === 'reuniao') return gravarReuniao();
  if (tipo === 'video') return anexarVideo();
  const arquivos = await anexos.escolher(tipo);
  for (const f of arquivos) {
    if (pendentes.length >= 6) { aviso('No máximo 6 anexos por mensagem'); break; }
    try {
      aviso(`Preparando ${f.name}…`, 1500);
      pendentes.push(await anexos.preparar(f));
    } catch (er) {
      aviso(er.message, 5000);
    }
  }
  if (pendentes.filter((a) => a.tipo === 'imagem').length > 4) {
    aviso('O modelo vê até 4 imagens por mensagem: deixei as 4 primeiras');
    const imgs = pendentes.filter((a) => a.tipo === 'imagem');
    imgs.slice(4).forEach((a) => anexos.apagar(a));
    pendentes = pendentes.filter((a) => a.tipo !== 'imagem' || imgs.indexOf(a) < 4);
  }
  desenharAnexos();
};
document.addEventListener('click', (e) => { if (!e.target.closest('#menuAnexo')) $('menuAnexo').hidden = true; });

/* ------------------------------ editar e reenviar ------------------------------ */

function comecarEdicao(indice) {
  if (estado.gerando) return aviso('Espere a resposta terminar.');
  const m = atual.mensagens[indice];
  if (!m) return;
  estado.editando = indice;
  entrada.value = m.content;
  pendentes = (m.anexos || []).filter((a) => a.tipo === 'imagem');
  desenharAnexos();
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
  return t / Math.min(cfg.contexto || 8192, modeloAtual()?.ctxMax || 1e9);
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
  const desenharEtapa = (nome, dados) => {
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
      if (nome === 'documentos') {
        const e = passo('documentos', dados.inteiros ? 'Lendo os arquivos inteiros' : dados.partes ? 'Arquivo grande: lendo parte por parte' : 'Procurando nos arquivos o que responde');
        dados.nomes.forEach((n) => etiqueta(e, n, 'ok'));
      }
      if (nome === 'ver') passo('ver', dados.imagens > 1 ? `Olhando ${dados.imagens} imagens` : 'Olhando a imagem');
      if (nome === 'observar') passo('observar', 'Observando a foto com atenção');
      if (nome === 'acao') passo('acao', 'Preparando a ação no celular');
      if (nome === 'biblioteca') passo('biblioteca', `Procurando na Biblioteca (${dados.nomes.join(', ')})`);
      if (nome === 'bibliotecaAchou') {
        const e = passo('bibliotecaAchou', `${dados.n} ${dados.n === 1 ? 'trecho encontrado' : 'trechos encontrados'}`);
        dados.docs.forEach((d) => etiqueta(e, d, 'ok'));
      }
      if (nome === 'bibliotecaNada') passo('bibliotecaNada', 'Nada sobre isso na Biblioteca — seguindo sem ela');
      if (nome === 'parte') passo('parte', `Lendo a parte ${dados.i} de ${dados.n}`);
      if (nome === 'reforco') passo('reforco', `Usando o ${dados.nome} para ${dados.para || 'aprofundar'}`);
      if (nome === 'trocaVisao') passo('trocaVisao', dados.audio ? `Usando o ${dados.nome} para ouvir o áudio` : `Usando o ${dados.nome} para a foto (vê melhor)`);
      if (nome === 'ouvir') {
        const e = passo('ouvir', 'Ouvindo o áudio');
        dados.nomes.forEach((n) => etiqueta(e, n, 'ok'));
      }
      if (nome === 'youtube') {
        const e = passo(`youtube${dados.videos ? 'b' : ''}`, dados.texto);
        (dados.videos || []).forEach((t) => etiqueta(e, t.length > 34 ? `${t.slice(0, 34)}…` : t, 'ok'));
      }
      if (nome === 'transcrever') passo('transcrever', `Transcrevendo: parte ${dados.i} de ${dados.n}`);
      if (nome === 'ocr') passo('ocr', `Texto na foto: “${dados.texto.slice(0, 60)}${dados.texto.length > 60 ? '…' : ''}”`);
      if (nome === 'agenda') passo('agenda', 'Lendo a sua agenda');
      if (nome === 'hipoteses') {
        const e = passo('hipoteses', 'Possibilidades');
        dados.nomes.forEach((n) => etiqueta(e, n));
      }
      if (nome === 'referencias') passo('referencias', 'Buscando fotos de referência na web');
      if (nome === 'comparar') passo('comparar', 'Comparando a foto (MobileCLIP)');
      if (nome === 'tarefas') passo('tarefas', 'Separando as tarefas da reunião');
      if (nome === 'imagens') passo('imagens', 'Buscando imagens na internet');
      if (nome === 'notas') passo('notas', 'Procurando nas suas notas');
      if (nome === 'conversas') passo('conversas', 'Procurando nas conversas antigas');
      if (nome === 'traduzir') passo('traduzir', 'Traduzindo');
      if (nome === 'notificacoes') passo('notificacoes', 'Lendo as notificações');
      if (nome === 'descrever') passo('descrever', 'Descrevendo a foto');
      if (nome === 'escrever' && (dados.documentos || dados.imagens)) { passo('escrever', 'Escrevendo a resposta'); return; }
      if (nome === 'escrever') {
        const t = dados.semPesquisa ? 'Respondendo sem pesquisar' : dados.semResultados ? 'A busca não respondeu — usando o que o modelo sabe' : `Escrevendo com ${dados.fontes} ${dados.fontes === 1 ? 'fonte' : 'fontes'}`;
        passo('escrever', t);
      }
  };
  return {
    etapa(nome, dados = {}) {
      // um passo mal enviado nunca derruba a resposta: avisa no console e segue
      const falta = faltandoEtapa(nome, dados);
      if (falta.length) { console.warn(`[etapa] "${nome}" sem ${falta.join(', ')}`, dados); return; }
      try { desenharEtapa(nome, dados); } catch (e) { console.warn('[etapa]', nome, e); }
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
/** Envia a mensagem. Devolve o texto da resposta (o modo voz fala ele). */
/* ------------------------------ "quer que eu me aprofunde?" ------------------------------ */

/** A última resposta tem oferta ainda não respondida? */
function ofertaAberta() {
  const m = atual.mensagens.at(-1);
  return m?.role === 'assistant' && m.oferta && !m.oferta.usada ? m : null;
}

/** Pergunta no fim da resposta + botões Aprofundar / Pesquisar mais / Resumir. */
function blocoOferta(m) {
  const d = document.createElement('div');
  d.className = 'oferta';
  d.innerHTML = `<p>${esc(aprofundar.TEXTO[m.oferta.tipo])}</p>
    <div class="oferta-botoes">
      <button class="chip-sugestao" data-o="aprofundar" type="button">Aprofundar</button>
      <button class="chip-sugestao" data-o="pesquisar" type="button">Pesquisar mais</button>
      <button class="chip-sugestao" data-o="resumir" type="button">Resumir</button>
    </div>`;
  d.onclick = (e) => {
    const tipo = e.target.closest('[data-o]')?.dataset.o;
    if (!tipo || estado.gerando) return;
    m.oferta.usada = true;
    d.remove();
    enviar({ aprofundar: 'Aprofunde', pesquisar: 'Pesquise mais', resumir: 'Resuma' }[tipo], { extra: { tipo, original: m.oferta.pergunta, anterior: m } });
  };
  return d;
}

/** Resposta fixa sem passar pelo modelo ("Tudo bem." depois de um "não"). */
async function respostaDireta(pergunta, texto) {
  $('entrada').value = '';
  ajustarAltura();
  atual.mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: texto, info: 'resposta direta' });
  desenharMensagens();
  rolar(true);
  await conv.salvar(atual).catch(() => {});
  return texto;
}

/** Com um modelo leve em uso: o maior já baixado para aprofundar/pesquisar (null se não tiver). */
async function modeloDeReforco() {
  const escolha = cfg.modeloReforco || 'auto';
  if (escolha === 'nenhum') return { modelo: null, motivo: 'desligado em Ajustes' };
  if (!modeloAtual()?.leve) return { modelo: null, motivo: 'o modelo atual já não é leve' };
  const baixados = new Set();
  for (const x of todosModelos().filter((m) => !m.leve)) {
    const t = await motor.baixado(x).catch((e) => { console.warn('[reforço] não conferiu', x.id, e); return 0; });
    if (t > 0) baixados.add(x.id);
  }
  const modelo = aprofundar.escolherReforco({ atual: modeloAtual(), catalogo: todosModelos(), baixados, escolha });
  return { modelo, motivo: modelo ? '' : baixados.size ? `escolhido "${escolha}" não está baixado` : 'nenhum modelo maior baixado' };
}

async function enviar(texto, { extra = null } = {}) {
  ultimoCorte = false;
  texto = String(texto || '').trim();
  if ((!texto && !pendentes.length) || estado.gerando) return;
  // resposta à oferta "quer que eu me aprofunde?" ("sim", "pesquisa", "não"…) ou toque nos botões
  const ofertada = !pendentes.length ? ofertaAberta() : null;
  if (!extra && ofertada) {
    const r = aprofundar.respostaAOferta(texto);
    if (r === 'nao') { ofertada.oferta.usada = true; document.querySelectorAll('#conversa .oferta').forEach((x) => x.remove()); return respostaDireta(texto, 'Tudo bem.'); }
    if (r) extra = { tipo: r === 'sim' ? ofertada.oferta.tipo : r, original: ofertada.oferta.pergunta, anterior: ofertada };
  }
  if (extra || ofertada) document.querySelectorAll('#conversa .oferta').forEach((x) => x.remove());
  if (extra) { const o = ofertaAberta(); if (o) o.oferta.usada = true; extra = { ...extra, ...aprofundar.pedido(extra.tipo, extra.original) }; }
  // por voz, aprofundar/pesquisar fala só o começo; o texto completo fica no chat
  modoVoz.soOComeco = !!extra && extra.tipo !== 'resumir';
  // a frase é o gatilho de uma rotina ("bom dia")? roda a sequência
  const rot = !pendentes.length && !estado.emRotina ? rotinas.porFrase(texto) : null;
  if (rot) return rodarRotina(rot);
  const imagensPend = pendentes.filter((a) => a.tipo === 'imagem');
  // fotos: usa o melhor modelo de visão baixado (E4B acerta bem mais que o E2B), se o ajuste estiver ligado
  const mFotos = imagensPend.length ? await modeloParaFotos() : null;
  if (imagensPend.length && !mFotos) {
    desenharAnexos();
    return aviso(`O ${modeloAtual()?.nome || 'modelo'} não vê imagens. Baixe um Gemma 4 ou tire a imagem.`, 5000);
  }
  const audiosPend = pendentes.filter((a) => a.tipo === 'audio');
  const mAudio = audiosPend.length ? await modeloParaAudio() : null;
  if (audiosPend.length && !mAudio) {
    desenharAnexos();
    return aviso('Para ouvir áudios, baixe um Gemma 4 (E2B ou E4B) em Ajustes → Modelos.', 5000);
  }
  // aprofundar/pesquisar com um modelo leve: usa o maior já baixado (modelo de reforço)
  const reforco = extra && extra.tipo !== 'resumir' ? await modeloDeReforco() : { modelo: null };
  const mReforco = reforco.modelo;
  // aprofundar: com o modelo maior, ele decide se pesquisa; só com o leve, pesquisa sempre (de cabeça ele inventa)
  if (extra?.tipo === 'aprofundar') extra.opcoes = { ...extra.opcoes, modo: mReforco || !modeloAtual()?.leve ? 'auto' : 'sempre' };
  const anexosMsg = pendentes;
  pendentes = [];
  const novosDocs = anexosMsg.filter((a) => a.tipo === 'arquivo');
  if (novosDocs.length) atual.documentos = [...(atual.documentos || []), ...novosDocs.map(({ id, nome, letras, paginas }) => ({ id, nome, letras, paginas }))];
  desenharAnexos();
  $('entrada').placeholder = 'Pergunte ou pesquise…';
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
  anexosDoEnvio = anexosMsg;
  desenharUsuario(texto, atual.mensagens.length);
  anexosDoEnvio = null;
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
  pipo.sentir('pensando');
  registro.comecar({
    conversa: atual, pedido: extra ? `${texto} → ${extra.tipo}: ${extra.pergunta}` : texto, anexos: anexosMsg, modelo: (mFotos || mAudio || mReforco || modeloAtual())?.nome || cfg.modelo,
    ajustes: { modo: cfg.modo, profundidade: cfg.profundidade, think: !!cfg.pensar, contexto: cfg.contexto, mtp: cfg.mtp, gpu: cfg.gpu, biblioteca: !!cfg.bibliotecaLigada, geracao: geracaoDe(modeloAtual()) },
    aparelho: await infoAparelho().catch(() => ({})),
    contexto: {
      voz: modoVoz.ativo ? (modoVoz.origem || 'botao') : undefined,
      bloqueado: modoVoz.ativo && modoVoz.bloqueio ? true : undefined,
      mensagensNaConversa: atual.mensagens.length,
      leve: !!modeloAtual()?.leve || undefined,
      aprofundar: extra?.tipo, reforco: mReforco?.nome || (extra ? `nenhum (${reforco.motivo})` : undefined),
      ...(await estadoDoAparelho()),
    },
  });
  let fimRegistro = { resultado: 'erro' };
  try {
    registro.etapa('carregar modelo');
    if (mFotos && mFotos.id !== cfg.modelo) cockpit.etapa('trocaVisao', { nome: mFotos.nome });
    if (!mFotos && mAudio && mAudio.id !== cfg.modelo) cockpit.etapa('trocaVisao', { nome: mAudio.nome, audio: true });
    if (!mFotos && !mAudio && mReforco) cockpit.etapa('reforco', { nome: mReforco.nome, para: extra.tipo === 'pesquisar' ? 'pesquisar mais' : 'aprofundar' });
    await garantirModelo(mFotos || mAudio || mReforco, { soTexto: !mFotos && !mAudio && !!mReforco });
    if (registro.emAndamento()) registro.emAndamento().modelo = `${acharModelo(cfg.modelo)?.nome || cfg.modelo} · ${motor.backendCarregado?.() || ''}`;
    if (registro.emAndamento()) registro.emAndamento().contexto.motor = { backend: motor.backendCarregado?.(), visao: motor.visaoCarregada?.(), audio: motor.audioCarregado?.(), mtp: motor.mtpCarregado?.(), ctxMax: modeloAtual()?.ctxMax };
    if (audiosPend.length && motor.nativo && !motor.audioCarregado()) await garantirAudio(modeloAtual());
    atual.modelo = cfg.modelo;
    const imagens = [];
    for (const a of imagensPend) imagens.push(motor.nativo ? await anexos.caminhoAbsoluto(a.caminho) : a.caminho);
    const documentos = [];
    for (const d of atual.documentos || []) {
      const t = await anexos.lerTexto(d.id);
      if (t) documentos.push({ nome: d.nome, texto: t });
    }
    if (imagens.length && motor.nativo && !motor.visaoCarregada()) throw new Error('A parte de visão do modelo não iniciou neste celular. Tente fechar e abrir o app.');
    await segundoPlano.iniciar();
    let blocoPensa = null;
    let inicioPensa = 0;
    // vídeo: diz ao modelo que as imagens são quadros e o áudio é a trilha do vídeo
    const vid = audiosPend.find((a) => a.video) || (imagensPend.some((a) => a.video) ? { video: { nome: imagensPend.find((a) => a.video).video } } : null);
    const mUsado = mFotos || mAudio || mReforco || modeloAtual();
    const perguntaModelo = extra ? extra.pergunta : vid
      ? `${texto || 'O que acontece neste vídeo?'}\n\n(Anexei o vídeo “${vid.video.nome}”${vid.video.duracao ? `, ${Math.round(vid.video.duracao)} s` : ''}: as imagens são quadros do vídeo em ordem, em grades 2x2 com o tempo no canto de cada quadro${audiosPend.some((a) => a.video) ? '; o áudio é a trilha do vídeo' : ''}.)`
      : texto;
    // pesquisar mais: sem a resposta anterior no histórico (o modelo leve copiava a própria resposta errada)
    const historicoModelo = extra?.tipo === 'pesquisar' && extra.anterior ? atual.mensagens.filter((m) => m !== extra.anterior) : atual.mensagens;
    const r = await responder(perguntaModelo, historicoModelo, {
      // modelos leves leem pouco de cada vez: pesquisa curta (3 páginas, sem a 2ª rodada)
      modo: cfg.modo, profundidade: mUsado?.leve && cfg.profundidade !== 'rapida' ? 'rapida' : cfg.profundidade, contexto: Math.min(cfg.contexto, mUsado?.ctxMax || cfg.contexto), resumo: atual.resumo || '', imagens, documentos,
      pensar: !!cfg.pensar, geracao: geracaoDe(mUsado), celular: cfg.acoesCelular !== false && !extra,
      biblioteca: cfg.bibliotecaLigada ? await bib.ativas() : [],
      audios: audiosPend.map((a) => ({ nome: a.nome, pedacos: a.pedacos, duracao: a.duracao, duracaoTxt: a.duracaoTxt, reuniao: !!a.reuniao })),
      conversaId: atual.id, voz: modoVoz.ativo, bloqueado: modoVoz.ativo && modoVoz.bloqueio, leve: !!mUsado?.leve,
      ...(extra ? extra.opcoes : {}),
      // aprofundar por voz: fala o começo e o resto fica escrito no chat
      ...(extra && extra.tipo !== 'resumir' ? { voz: false } : {}),
    }, {
      etapa: (n, d) => { cockpit.etapa(n, d); segundoPlano.etapa(n); registro.etapa(n, d); pipo.etapa(n); },
      pensamento: (t) => {
        if (!blocoPensa) {
          inicioPensa = performance.now();
          blocoPensa = blocoPensamento('', true);
          blocoPensa.classList.add('ativo');
          blocoPensa.querySelector('summary span').textContent = 'Pensando…';
          caixa.before(blocoPensa);
        }
        blocoPensa.querySelector('.texto-pensamento').textContent = t;
        rolar();
      },
      texto: (t) => {
        parcial = t;
        if (modoVoz.ativo && !modoVoz.soOComeco) modoVoz.fala?.alimentar(t); // fala enquanto escreve
        if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; caixa.innerHTML = md(parcial); rolar(); });
      },
    });
    const seg = (performance.now() - inicio) / 1000;
    cockpit.fim(seg);
    pipo.terminou();
    registrarVelocidade(motor.modeloCarregado(), r.porSegundo);
    ultimoCorte = !!r.uso?.cortou;
    const final = r.texto?.trim() || parcial.trim() || '(sem resposta)';
    const nomeModelo = mUsado?.nome || '';
    const info = `${nomeModelo}${r.porSegundo ? ` · ${r.porSegundo.toFixed(1)} tok/s` : ''} · ${seg.toFixed(0)} s${r.uso?.tokens ? ` · memória ${Math.min(99, Math.round((r.uso.tokens / Math.min(cfg.contexto, modeloAtual()?.ctxMax || cfg.contexto)) * 100))}%` : ''}`;
    const tipoOferta = aprofundar.decidirOferta({ pergunta: texto, resposta: final, r, leve: !!modeloAtual()?.leve, quando: cfg.oferecerAprofundar || 'leves', jaAprofundou: !!extra && extra.tipo !== 'resumir' });
    const resposta = { role: 'assistant', content: final, fontes: r.fontes, info, ...(tipoOferta ? { oferta: { tipo: tipoOferta, pergunta: extra?.original || texto } } : {}), ...(r.imagensWeb?.length ? { imagensWeb: r.imagensWeb } : {}), ...(r.atalhos?.length ? { atalhos: r.atalhos } : {}), ...(r.pensamento ? { pensamento: r.pensamento } : {}), ...(r.identificacao ? { identificacao: r.identificacao } : {}), ...(r.acao ? { acao: r.acao } : {}), ...(r.transcricao ? { transcricao: r.transcricao } : {}) };
    if (blocoPensa) {
      blocoPensa.classList.remove('ativo');
      blocoPensa.open = false;
      blocoPensa.querySelector('summary span').textContent = `Pensou por ${Math.max(1, Math.round((performance.now() - inicioPensa) / 1000))} s`;
      if (r.pensamento) blocoPensa.querySelector('.texto-pensamento').textContent = r.pensamento;
    } else if (r.pensamento) caixa.before(blocoPensamento(r.pensamento));
    atual.mensagens.push({ role: 'user', content: texto, ...(anexosMsg.length ? { anexos: anexosMsg } : {}) }, resposta);
    await conv.salvar(atual).catch((e) => console.warn('[conversas]', e));
    cancelAnimationFrame(quadro);
    caixa.classList.remove('cursor');
    caixa.innerHTML = md(final, r.fontes);
    if (r.imagensWeb?.length) caixa.after(blocoImagensWeb(r.imagensWeb, r.tipo === 'produto'));
    if (r.atalhos?.length) caixa.after(blocoAtalhos(r.atalhos));
    if (r.identificacao?.length) el.append(blocoIdentificacao(r.identificacao));
    if (r.transcricao && r.transcricao !== final) el.append(blocoTranscricao(r.transcricao));
    if (resposta.acao) el.append(cartaoAcao(resposta));
    if (r.fontes?.length) el.append(cartoesFontes(r.fontes));
    if (resposta.oferta) el.append(blocoOferta(resposta));
    el.append(barraAcoes(resposta));
    rolar();
    if (!modoVoz.ativo && (cfg.lerRespostas === 'sempre' || (cfg.lerRespostas === 'voz' && falando))) falar(final, { velocidade: cfg.velocidadeVoz, resumo: true }).catch(() => {});
    segundoPlano.pronta(atual.titulo !== 'Nova conversa' ? atual.titulo : texto, final);
    respostaDoEnvio = final;
    fimRegistro = { resultado: r.parado ? 'parado' : 'concluido', resposta: final, fontes: r.fontes, uso: r.uso, info, rota: r.rota || (r.tipo ? r.tipo : '') };
  } catch (e) {
    fimRegistro = { resultado: 'erro', erro: e, resposta: parcial };
    if (!/interromp|parad|cancel/i.test(e?.message || '')) pipo.errou(); else pipo.sentir('neutro');
    console.error(e);
    caixa.classList.remove('cursor');
    caixa.innerHTML = `<p class="erro">${esc(e.message || String(e))}</p>`;
    cockpit.fim((performance.now() - inicio) / 1000);
  } finally {
    estado.gerando = false;
    $('btnEnviar').classList.remove('gerando');
    atualizarTopo();
    atualizarMemoria(ultimoCorte);
    segundoPlano.parar();
    estadoDoAparelho().then((fim) => registro.terminar({ ...fimRegistro, fim }));
  }
  const r = respostaDoEnvio;
  respostaDoEnvio = '';
  return r;
}
let respostaDoEnvio = '';

/** Roda os passos de uma rotina, um depois do outro, numa conversa nova. Parar a resposta para a rotina. */
async function rodarRotina(r) {
  if (!r?.passos?.length || estado.emRotina) return;
  if (estado.gerando) return aviso('Espere a resposta atual terminar');
  estado.emRotina = true;
  try {
    novaConversa();
    atual.titulo = `Rotina: ${r.nome}`;
    aviso(`Rotina “${r.nome}”: ${r.passos.length} passo${r.passos.length === 1 ? '' : 's'}`, 2500);
    for (const p of r.passos) {
      const resp = await enviar(p);
      if (!resp) break; // parou ou deu erro
    }
  } finally {
    estado.emRotina = false;
    rotinas.reagendarTodas().catch(() => {});
  }
}
estado.rodarRotina = rodarRotina;

/* ------------------------------ gravar do microfone ------------------------------ */

const fmtTempo = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Grava com o microfone (16 kHz mono, no nativo). modo: 'anexo' (vira anexo), 'ditado' (Gemma transcreve para a caixa)
 * ou 'conversa' (modo voz: para sozinho depois de ~1,4 s de silêncio). Resolve com { caminho, duracao } ou null.
 */
const gravacao = {
  resolver: null,
  async comecar({ modo = 'anexo', autoParar = false } = {}) {
    if (!motor.nativo) { aviso('Gravar só funciona no app instalado.'); return null; }
    if (this.resolver) return null;
    if (!(await pedirMicrofone())) { aviso('Sem permissão do microfone.'); return null; }
    calar();
    try { await Nativo.gravarIniciar({ segundoPlano: modo === 'reuniao' }); } catch (e) { aviso(e.message, 4000); return null; }
    const barra = $('barraGravacao');
    const t0 = performance.now();
    let falou = false;
    let silencioDesde = 0;
    $('gravModo').textContent = { anexo: 'gravando', ditado: 'ditado offline', conversa: '', reuniao: 'reunião · pode apagar a tela' }[modo] || '';
    barra.hidden = modo === 'conversa';
    const ouvinte = await Nativo.addListener('gravarNivel', (d) => {
      const n = Number(d.nivel) || 0;
      $('gravNivel').style.width = `${Math.min(100, n * 140)}%`;
      $('vozOrbe')?.style.setProperty('--nivel', String(Math.min(1, n * 1.6)));
      const s = (performance.now() - t0) / 1000;
      $('gravTempo').textContent = fmtTempo(s);
      if (s > (modo === 'reuniao' ? 5400 : 600)) this.parar(); // no máximo 10 min (reunião: 90 min)
      if (autoParar) {
        if (n > 0.07) { falou = true; silencioDesde = 0; } else if (falou) {
          silencioDesde ||= performance.now();
          if (performance.now() - silencioDesde > 1400) this.parar();
        } else if (s > 12) this.cancelar(); // ninguém falou
      }
    });
    return new Promise((resolve) => {
      this.resolver = (r) => { ouvinte.remove(); barra.hidden = true; this.resolver = null; resolve(r); };
    });
  },
  async parar() {
    if (!this.resolver) return;
    const fim = this.resolver;
    this.resolver = () => {};
    try { fim(await Nativo.gravarParar()); } catch (e) { aviso(e.message); fim(null); }
  },
  async cancelar() {
    if (!this.resolver) return;
    const fim = this.resolver;
    this.resolver = () => {};
    await Nativo.gravarCancelar().catch(() => {});
    fim(null);
  },
};
$('gravParar').onclick = () => gravacao.parar();
$('gravCancelar').onclick = () => gravacao.cancelar();

/** Grava e anexa à próxima mensagem. */
async function gravarAnexo() {
  const r = await gravacao.comecar({ modo: 'anexo' });
  if (!r) return;
  if (r.duracao < 0.5) return aviso('Gravação curta demais');
  try {
    pendentes.push(await anexos.deGravacao(r.caminho, r.duracao));
    desenharAnexos();
  } catch (e) { aviso(e.message, 4000); }
}

/** Gravador de reunião: grava (até 90 min, com a tela apagada) e já manda transcrever, resumir e tirar as tarefas. */
async function gravarReuniao() {
  const m = await modeloParaAudio();
  if (!m) return aviso('Para ouvir a gravação, baixe um Gemma 4 (E2B ou E4B) em Ajustes → Modelos.', 5000);
  const r = await gravacao.comecar({ modo: 'reuniao' });
  if (!r) return;
  if (r.duracao < 2) return aviso('Gravação curta demais');
  try {
    const a = await anexos.deGravacao(r.caminho, r.duracao);
    a.nome = `Reunião ${new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} (${a.duracaoTxt})`;
    a.reuniao = true;
    pendentes.push(a);
    desenharAnexos();
    if (r.duracao > 300) aviso('Transcrever leva alguns minutos (cerca de 1/4 do tempo gravado). Pode sair do app.', 6000);
    entrada.value = '';
    enviar(PEDIDO_REUNIAO);
  } catch (e) { aviso(e.message, 4000); }
}
const PEDIDO_REUNIAO = 'Resuma esta reunião: assuntos, decisões e tarefas (quem faz o quê e até quando).';

/** Vídeo: quadros em grades 2x2 (o Gemma vê) + a trilha de áudio (o Gemma ouve). */
async function anexarVideo() {
  if (!motor.nativo) return aviso('Vídeo só funciona no app instalado.');
  let ouvinte = null;
  try {
    ouvinte = await ferramentas.Ferramentas.addListener('videoEstado', (e) => aviso(e.texto, 2500));
    const r = await ferramentas.Ferramentas.videoEscolher();
    const grades = Array.from(r.grades || []);
    for (const [i, g] of grades.entries()) {
      const f = await arquivoComoFile(g, `${r.nome} — quadros ${i + 1}.jpg`, 'image/jpeg');
      const img = await anexos.preparar(f);
      img.video = r.nome;
      pendentes.push(img);
    }
    const ped = Array.from(r.pedacos || []);
    if (ped.length) {
      const d = r.duracaoAudio || r.duracao;
      pendentes.push({ tipo: 'audio', id: r.id, nome: `Áudio de ${r.nome}`, caminho: '', uri: '', pedacos: ped, duracao: d, duracaoTxt: `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}`, video: { nome: r.nome, duracao: r.duracao, quadros: r.quadros } });
    }
    desenharAnexos();
    aviso(`Vídeo pronto: ${r.quadros} quadros${ped.length ? ' + áudio' : ' (sem áudio)'}. Escreva o que quer saber.`, 4000);
    entrada.focus();
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) aviso(e.message, 5000);
  } finally {
    ouvinte?.remove?.();
  }
}

/** Ditado offline: grava, o Gemma 4 transcreve. */
async function ditarComGemma({ autoParar = false, noModoVoz = false } = {}) {
  const r = await gravacao.comecar({ modo: autoParar ? 'conversa' : 'ditado', autoParar });
  if (!r || r.duracao < 0.4) return '';
  const m = await modeloParaAudio();
  if (!m) { aviso('O ditado offline precisa de um Gemma 4 baixado.', 4000); return ''; }
  const antes = $('entrada').placeholder;
  $('entrada').placeholder = 'Transcrevendo…';
  try {
    await garantirAudio(m);
    const tmp = await anexos.deGravacao(r.caminho, r.duracao);
    const t = await transcrever(tmp.pedacos);
    anexos.apagar(tmp);
    return t.replace(/^\[[^\]]*\]\s*/, '');
  } catch (e) {
    if (noModoVoz && /áudio do Gemma|parte de áudio|sem a parte de áudio/i.test(e.message || '')) return null;
    aviso(e.message, 6000);
    return '';
  } finally {
    $('entrada').placeholder = antes;
  }
}

/* ------------------------------ modo conversa por voz ------------------------------ */


/** RAM livre, bateria e temperatura (o celular quente fica mais lento: aparece no relatório). */
async function estadoDoAparelho() {
  try {
    const e = await ferramentas.estado();
    return { ramLivreGB: e.ramLivre ? Math.round((e.ramLivre / 1e9) * 10) / 10 : undefined, bateria: e.bateria, carregando: e.carregando || undefined, temperatura: e.temperatura, economia: e.economia || undefined };
  } catch { return {}; }
}

const modoVoz = {
  ativo: false,
  pausado: false,
  estado(t, texto = '') {
    $('vozEstado').textContent = t;
    $('vozTexto').textContent = texto;
    $('modoVoz').dataset.estado = { 'Ouvindo…': 'ouvindo', 'Abrindo o microfone…': 'ouvindo', 'Pensando…': 'pensando', 'Falando…': 'falando' }[t] || '';
  },
  async abrir({ bloqueio = false, origem = '' } = {}) {
    if (!motor.nativo) return aviso('O modo voz funciona no app instalado.');
    if (this.ativo) return;
    if (estado.gerando) {
      if (!bloqueio) return aviso('Espere a resposta terminar.');
      motor.parar(); // chamado pelo assistente: a pessoa quer falar agora
    }
    // a palavra de ativação solta o microfone enquanto o modo voz conversa
    Sistema.escutaPausar({ pausar: true }).catch(() => {});
    this.bloqueio = bloqueio;
    this.origem = origem;
    // assistente / palavra / fone: conversa nova, para não misturar com o assunto aberto
    if (origem && atual.mensagens.length) novaConversa();
    this.ativo = true;
    this.pausado = false;
    this.semGemma = false;
    this.semJarvis = false;
    $('modoVoz').querySelector('.voz-dica').textContent = this.usaJarvis() ? 'Conversando com o Jarvis do PC. Ele responde e volta a ouvir.' : 'Fale normalmente. O AuGPT responde em voz e volta a ouvir.';
    $('modoVoz').hidden = false;
    $('vozPausar').textContent = 'Pausar';
    this.ciclo();
  },
  fechar() {
    this.ativo = false;
    Sistema.escutaPausar({ pausar: false }).catch(() => {});
    if (this.bloqueio) { this.bloqueio = false; Sistema.sairDoBloqueio().catch(() => {}); }
    this.fala?.cancelar();
    this.pararVigia();
    if (this.pararEscuta) pararFrase('fechou o modo voz');
    $('vozAcao').hidden = true;
    $('modoVoz').hidden = true;
    pararDeOuvir();
    gravacao.cancelar();
    calar();
  },
  /** Ouve uma fala: ditado do Android (ao vivo) ou gravação + Gemma (offline), conforme o ajuste. */
  async ouvirUma() {
    if (cfg.ditado === 'gemma' && !this.semGemma) {
      const t = await ditarComGemma({ autoParar: true, noModoVoz: true });
      if (t !== null) return t;
      // o áudio do Gemma não subiu: segue a conversa com o ditado do Android
      this.semGemma = true;
      aviso('Áudio do Gemma indisponível agora: usando o ditado do Android no modo voz.', 5000);
    }
    if (estaOuvindo()) await pararDeOuvir();
    if (!this.ativo) return '';
    // ditado nativo: espera pausas, emenda quando a pessoa continua e só bipa quando o microfone abriu
    const t0 = Date.now();
    let pronto = false;
    this.pararEscuta = () => pararFrase('tocou');
    const r = await ouvirFrase({
      aoPronto: () => { pronto = true; this.estado('Ouvindo…', this.dicaOuvindo || ''); if (!this.interrompido && !this.vazios) som('ouvindo'); },
      aoParcial: (t) => { $('vozTexto').textContent = t; },
      silencioMs: cfg.vozSilencioMs || 1800,
      esperaMs: this.vazios ? 12000 : 7000,
      reconhecedor: cfg.vozReconhecedor || 'auto',
    }).catch((e) => ({ texto: '', motivo: `erro: ${e.message || e}`, diag: [] }));
    this.pararEscuta = null;
    const limpo = semPalavraDeAtivacao(r.texto);
    registro.voz({ origem: this.origem || 'botao', ouviu: r.texto, usado: limpo, motivo: r.motivo, falou: r.falou, prontoEmMs: pronto ? undefined : null, duracaoMs: Date.now() - t0, diag: r.diag });
    return limpo;
  },
  /**
   * Interromper falando: enquanto o AuGPT fala, o microfone (com cancelamento de eco) fica atento.
   * Se a pessoa começar a falar por cima, ele cala e volta a ouvir.
   */
  vigiarInterrupcao() {
    if (this.vigiando || cfg.interromperFalando === false || !motor.nativo) return;
    this.vigiando = true;
    // espera a voz do AuGPT firmar antes de aprender o "fundo" (no começo o eco confundia o detector)
    const t0 = Date.now();
    new Promise((r) => setTimeout(r, 700))
      .then(() => (this.vigiando ? Nativo.vadIniciar({ sensibilidade: cfg.sensibilidadeInterromper || 'media' }) : Promise.reject(new Error('parou'))))
      .then(() => Nativo.addListener('vadFala', async (d) => {
        if (!this.vigiando) return;
        registro.voz({ origem: this.origem || 'botao', motivo: 'interrompeu (detectou fala enquanto o AuGPT falava)', duracaoMs: Date.now() - t0, diag: [{ ms: Date.now() - t0, e: 'vadFala', d }] });
        this.interrompido = true;
        this.pararVigia();
        this.fala?.cancelar();
        await calar();
        if (estado.gerando) motor.parar();
      }))
      .then((h) => { if (this.vigiando) this.ouvinteVad = h; else h?.remove?.(); })
      .catch(() => { this.vigiando = false; });
  },
  pararVigia() {
    if (!this.vigiando) return;
    this.vigiando = false;
    this.ouvinteVad?.remove?.();
    this.ouvinteVad = null;
    Nativo.vadParar().catch(() => {});
  },
  /** Ações que pedem confirmação: mostra o cartão no próprio modo voz e aceita "sim"/"não" falado ou o toque. */
  async confirmarPorVoz(m) {
    const a = m.acao;
    const escolhas = a.escolhas?.length > 1 ? a.escolhas : [];
    const painel = $('vozAcao');
    painel.innerHTML = `<b>${esc(a.titulo)}</b>${(a.linhas || []).map((l) => `<p>${esc(l)}</p>`).join('')}
      ${escolhas.length ? `<div class="voz-escolhas">${escolhas.map((c, i) => `<button class="botao pequeno secundario" data-v="${i}" type="button">${i + 1}. ${esc(c.nome)} · ${esc(c.numero)}</button>`).join('')}</div>` : ''}
      <div class="voz-botoes"><button class="botao secundario" data-v="nao" type="button">Cancelar</button><button class="botao" data-v="sim" type="button">Confirmar</button></div>`;
    painel.hidden = false;
    let tocou = null;
    const toque = new Promise((r) => { tocou = r; });
    painel.onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { tocou(b.dataset.v); this.pararEscuta?.(); } };

    const linhas = (a.linhas || []).join('. ');
    let pergunta = `${a.titulo}. ${linhas}. `;
    pergunta += escolhas.length
      ? `Tenho ${escolhas.length} opções: ${escolhas.map((c, i) => `${ORDINAIS[i] || i + 1}, ${c.nome}${c.tipo ? `, ${c.tipo}` : ''}`).join('; ')}. Qual delas? Ou diga cancelar.`
      : 'Posso fazer? Diga sim ou não.';
    this.estado('Falando…', '');
    await Promise.race([falar(pergunta, { velocidade: cfg.velocidadeVoz }).catch(() => {}), toque]);

    let decisao = null;
    for (let tentativa = 0; tentativa < 3 && this.ativo && decisao === null; tentativa++) {
      const ja = await Promise.race([toque, new Promise((r) => setTimeout(() => r(null), 0))]);
      if (ja !== null) { decisao = ja; break; }
      calar();
      this.dicaOuvindo = escolhas.length ? 'Diga “o primeiro”, “o segundo”… ou “cancelar”' : 'Diga “sim” ou “não”';
      this.estado('Abrindo o microfone…', this.dicaOuvindo);
      const fala = await Promise.race([this.ouvirUma(), toque.then((v) => `__${v}`)]);
      this.dicaOuvindo = '';
      if (fala?.startsWith?.('__')) { decisao = fala.slice(2); break; }
      decisao = entenderResposta(fala || '', escolhas.length);
      if (decisao === null && fala) {
        this.estado('Falando…', '');
        await falar(escolhas.length ? 'Não entendi. Diga o número da opção, ou cancelar.' : 'Não entendi. Diga sim ou não.', { velocidade: cfg.velocidadeVoz }).catch(() => {});
      }
    }
    painel.hidden = true;
    painel.onclick = null;
    if (!this.ativo) return;
    const cartao = [...document.querySelectorAll('#conversa .cartao-acao')].at(-1);
    if (decisao === null || decisao === 'nao') {
      if (decisao === 'nao') cartao?.querySelector('[data-a=nao]')?.click();
      this.estado('Falando…', '');
      await falar(decisao === null ? 'Deixei para depois. A ação ficou no chat para você confirmar.' : 'Cancelado.', { velocidade: cfg.velocidadeVoz }).catch(() => {});
      return;
    }
    if (/^\d+$/.test(decisao)) { a.escolhido = Number(decisao); const r = cartao?.querySelectorAll('.acao-escolhas input')[a.escolhido]; if (r) r.checked = true; }
    const ok = cartao?.querySelector('[data-a=ok]');
    if (!ok) return;
    this.estado('Pensando…', 'Fazendo…');
    ok.click();
    // espera o cartão terminar (vira "Feito" ou o botão volta depois de um erro)
    const ini = Date.now();
    while (Date.now() - ini < 12000 && a.estado !== 'feito' && (ok.disabled || Date.now() - ini < 300)) await new Promise((r) => setTimeout(r, 150));
    this.estado('Falando…', '');
    await falar(a.estado === 'feito' ? 'Pronto, feito.' : 'Não consegui fazer. Veja o aviso no chat.', { velocidade: cfg.velocidadeVoz }).catch(() => {});
  },
  usaJarvis() { return !!cfg.vozJarvis && !this.semJarvis && !!jarvis.pareado(); },
  /** A fala vai para o Jarvis do PC. false = ele não atendeu, e quem responde é o AuGPT do celular. */
  async comJarvis(fala) {
    const dizer = (t) => falar(t, { velocidade: cfg.velocidadeVoz }).catch(() => {});
    const painel = $('vozAcao');
    painel.hidden = true;
    let erro = '';
    const c = jarvis.perguntar(fala, {
      aoComecar: () => { if (this.ativo) this.estado('Falando…', ''); this.vigiarInterrupcao(); },
      aoFala: (f) => { $('vozTexto').textContent = f; },
      aoErro: (t) => { erro = t; },
      ler: dizer,
      aoMostrar: (o) => {
        painel.replaceChildren(...(o.imagens || []).filter((i) => /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(i.url)).map((i) => {
          const img = document.createElement('img');
          img.src = i.url; img.alt = i.titulo || o.titulo || ''; img.style.cssText = 'max-width:100%;border-radius:12px;margin:4px 0';
          return img;
        }), ...(o.mensagens || []).map((m) => {
          const p = document.createElement('p');
          p.textContent = `${m.grupo ? `${m.grupo}, ` : ''}${m.de}: ${m.texto}`;
          return p;
        }));
        painel.style.cssText = 'max-height:45vh;overflow:auto';
        painel.hidden = false;
      },
    });
    this.fala = c; // Interromper, falar por cima e fechar cancelam por aqui
    const fim = await c.fim;
    this.fala = null;
    this.pararVigia();
    registro.voz({ origem: this.origem || 'botao', motivo: `Jarvis do PC: ${fim}` });
    if (this.interrompido) { this.interrompido = false; som('ouvindo'); }
    if (!this.ativo || fim === 'ok' || fim === 'cancelado') return true;
    this.estado('Falando…', '');
    if (fim === 'sem-pc') {
      this.semJarvis = true; // nesta conversa, não espera o PC de novo a cada fala
      await dizer('O Jarvis do PC não atendeu. Respondo por aqui.');
      return false;
    }
    await dizer(fim === 'recusado' ? 'O código do Jarvis mudou. Leia o código novo nos ajustes.' : erro || 'A ligação com o PC caiu no meio.');
    return true;
  },
  async ciclo() {
    let vazios = 0;
    this.vazios = 0;
    while (this.ativo) {
      if (this.pausado) { await new Promise((r) => setTimeout(r, 300)); continue; }
      this.estado('Abrindo o microfone…');
      const fala = (await this.ouvirUma()).trim();
      if (!this.ativo) break;
      if (!fala) {
        this.vazios = ++vazios;
        if (vazios >= 3) { this.pausado = true; $('vozPausar').textContent = 'Continuar'; this.estado('Pausado', 'Toque em Continuar para falar de novo.'); }
        continue;
      }
      vazios = 0;
      this.vazios = 0;
      if (/^(sair|tchau|encerrar|parar|desligar)( do modo voz)?\.?$/i.test(fala)) { this.fechar(); break; }
      // celular bloqueado: ações e coisas pessoais só depois de desbloquear (digital/PIN)
      // (o Jarvis do PC sabe da agenda, da memória e do WhatsApp: para ele, sempre)
      if (this.bloqueio && (this.usaJarvis() || pedidoPessoal(fala))) {
        this.estado('Falando…', '');
        const aviso1 = falar('Para isso, desbloqueie o celular.', { velocidade: cfg.velocidadeVoz }).catch(() => {});
        const { ok } = await Sistema.desbloquear().catch(() => ({ ok: false }));
        await aviso1;
        if (!ok) continue;
        this.bloqueio = false;
      }
      this.estado('Pensando…', fala);
      som('pensando');
      if (this.usaJarvis() && await this.comJarvis(fala)) continue;
      if (!this.ativo) break;
      this.estado('Pensando…', fala);
      estado.perguntouFalando = true;
      // começa a falar a 1ª frase enquanto o resto ainda está sendo escrito
      this.fala = criarFalaContinua(() => { if (this.ativo) this.estado('Falando…', ''); this.vigiarInterrupcao(); });
      const resposta = await enviar(fala);
      const corrente = this.fala;
      if (!this.ativo) { corrente?.cancelar(); break; }
      const ultima = atual.mensagens.at(-1);
      if (resposta && ultima?.acao?.nativo && !ultima.acao.estado) { corrente.cancelar(); await this.confirmarPorVoz(ultima); }
      else if (resposta) {
        if (!corrente.comecou) { this.estado('Falando…', ''); this.vigiarInterrupcao(); }
        await corrente.terminar(this.soOComeco ? comecoFalado(resposta) : resposta);
        // "quer que eu me aprofunde?": a próxima fala ("sim", "pesquisa", "não") responde
        const ult = atual.mensagens.at(-1);
        if (this.ativo && !this.interrompido && ult?.oferta && !ult.oferta.usada) {
          await falar(aprofundar.TEXTO[ult.oferta.tipo], { velocidade: cfg.velocidadeVoz }).catch(() => {});
        }
      } else corrente.cancelar();
      this.soOComeco = false;
      this.fala = null;
      this.pararVigia();
      if (this.interrompido) { this.interrompido = false; som('ouvindo'); }
    }
  },
};
$('btnModoVoz').onclick = () => modoVoz.abrir();
// aquece a GPU quando o usuário vai escrever (a 1ª chamada depois de parado lia ~3x mais devagar)
$('entrada').addEventListener('focus', () => motor.aquecer?.());
$('entrada').addEventListener('input', () => motor.aquecer?.(), { passive: true });
$('fecharVoz').onclick = () => modoVoz.fechar();
$('vozInterromper').onclick = async () => {
  // corta a fala ou a resposta e volta a ouvir
  modoVoz.fala?.cancelar();
  modoVoz.pararVigia();
  await calar();
  if (estado.gerando) motor.parar();
};
$('vozPausar').onclick = () => {
  modoVoz.pausado = !modoVoz.pausado;
  $('vozPausar').textContent = modoVoz.pausado ? 'Continuar' : 'Pausar';
  if (modoVoz.pausado) { pararDeOuvir(); gravacao.cancelar(); calar(); modoVoz.estado('Pausado'); }
};

/* ------------------------------ segundo plano e notificações ------------------------------ */

const TEXTO_ETAPA = {
  entender: 'Entendendo o pedido…', buscar: 'Pesquisando na web…', ler: 'Lendo as páginas…', trechos: 'Escolhendo os trechos…',
  conferir: 'Conferindo as fontes…', documentos: 'Lendo os arquivos…', ver: 'Olhando a imagem…', escrever: 'Escrevendo a resposta…',
};
const segundoPlano = {
  ligado: false,
  async iniciar() {
    if (!sistemaNativo || cfg.segundoPlano === false) return;
    // a primeira vez pede a permissão de notificação (Android 13+); sem ela o serviço funciona escondido
    if (!cfg.pediuNotificacao) {
      cfg.pediuNotificacao = true;
      salvarCfg();
      await Sistema.notificacoesPedir().catch(() => {});
    }
    try { await Sistema.segundoPlanoIniciar({ texto: 'Entendendo o pedido…' }); this.ligado = true; } catch (e) { console.warn('[segundo plano]', e); }
  },
  etapa(n) {
    if (this.ligado && TEXTO_ETAPA[n]) Sistema.segundoPlanoAtualizar({ texto: TEXTO_ETAPA[n] }).catch(() => {});
  },
  parar() {
    if (!this.ligado) return;
    this.ligado = false;
    Sistema.segundoPlanoParar().catch(() => {});
  },
  pronta(titulo, texto) {
    if (!sistemaNativo || cfg.avisarPronta === false || document.visibilityState === 'visible') return;
    const corrido = String(texto).replace(/[#*_`>]/g, '').replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim();
    Sistema.notificar({ titulo: `Resposta pronta · ${String(titulo).slice(0, 60)}`, texto: corrido.slice(0, 300) }).catch(() => {});
  },
};

/* ------------------------------ compartilhar ------------------------------ */

async function compartilharResposta(m) {
  const fontes = (m.fontes || []).filter((f) => f.url).map((f) => `- ${f.titulo}: ${f.url}`).join('\n');
  const texto = `${m.content.replace(/\s*\[\d{1,2}(?:\s*[,;]\s*\d{1,2})*\]/g, '')}${fontes ? `\n\nFontes:\n${fontes}` : ''}\n\n— AuGPT`;
  if (sistemaNativo) return Sistema.compartilharTexto({ texto, titulo: atual.titulo }).catch((e) => aviso(e.message));
  if (navigator.share) return navigator.share({ text: texto }).catch(() => {});
  await navigator.clipboard?.writeText(texto).catch(() => {});
  aviso('Copiado para compartilhar');
}

/** Recebeu algo de outro app ("Compartilhar → AuGPT"): texto vai para a caixa, arquivos viram anexos. */
async function anexarRecebidos(d) {
  for (const a of d.arquivos || []) {
    try {
      const f = await arquivoComoFile(a.caminho, a.nome, a.mime);
      pendentes.push(await anexos.preparar(f));
    } catch (e) {
      aviso(e.message, 5000);
    }
  }
  desenharAnexos();
}

/** Widget, atalhos do ícone, janelinha rápida e notificações pedem uma tela ao abrir o app. */
let telaEmAndamento = false;
async function abrirTelaPedida(d) {
  const tela = d?.tela;
  if (!tela || telaEmAndamento) return;
  telaEmAndamento = true;
  try {
    if (folhaAberta()) fecharFolha();
    if (gavetaAberta()) fecharGaveta();
    if (tela === 'voz') await modoVoz.abrir({ bloqueio: !!d.bloqueio, origem: d.texto });
    else if (tela === 'notas') abrirNotas();
    else if (tela === 'manga') abrirManga();
    else if (tela === 'nova') { novaConversa(); entrada.focus(); }
    else if (tela === 'ditar') { if (!estado.gerando) $('btnMic').click(); }
    else if (tela === 'rotina') { const r = rotinas.pegar(d.texto); if (r) await rodarRotina(r); else aviso('Essa rotina não existe mais'); }
    else if (tela === 'foto') $('menuAnexo').querySelector('[data-anexo="camera"]')?.click();
    else if (tela === 'perguntar' && d.texto) {
      if (estado.gerando) { entrada.value = d.texto; ajustarAltura(); aviso('Espere a resposta atual terminar e envie'); }
      else { novaConversa(); await enviar(d.texto); }
    }
  } finally {
    telaEmAndamento = false;
  }
}

/** Scanner de documentos: depois de digitalizar, a mesma folha do compartilhamento (com PDF). */
async function digitalizarDocumento() {
  try {
    const r = await ferramentas.digitalizar();
    if (!r.texto?.trim()) aviso('Não achei texto nas páginas (só o PDF ficou pronto)', 4000);
    receberCompartilhado({
      arquivos: r.texto?.trim() ? [{ caminho: r.txt, nome: `${r.nome}.txt`, mime: 'text/plain' }] : [],
      texto: r.texto?.trim() ? '' : r.nome,
      digitalizado: { pdf: r.pdf, nome: r.nome, paginas: r.paginas, texto: r.texto || '' },
    });
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) aviso(e.message, 5000);
  }
}

/** Botões que levam à tela citada na resposta de ajuda ("Abrir Ajustes → Aparência"). */
function blocoAtalhos(atalhos) {
  const d = document.createElement('div');
  d.className = 'atalhos-ajuda';
  d.innerHTML = atalhos.map((a) => `<button class="botao pequeno secundario" data-tela="${esc(a.tela)}" type="button">Abrir ${esc(a.rotulo)} ${ICONES.direita}</button>`).join('');
  d.onclick = (e) => { const b = e.target.closest('[data-tela]'); if (b) abrirTelaAjuda(b.dataset.tela); };
  return d;
}

function abrirTelaAjuda(tela) {
  const [onde, qual] = tela.split(':');
  if (onde === 'ajustes') return abrirAjustes(qual);
  if (onde === 'galeria') return abrirGaleria(qual);
  if (onde === 'manga') return abrirManga();
  if (onde === 'tradutor') return abrirTradutor();
  if (onde === 'notas') return abrirNotas();
  if (onde === 'biblioteca') return abrirBiblioteca();
  if (onde === 'explorar') return abrirExplorar();
  if (onde === 'gaveta') return abrirGaveta();
  entrada.focus();
}

/** Algo chegou de outro app (compartilhar ou texto selecionado): abre a folha com o que fazer. */
async function receberCompartilhado(d) {
  if (!d || (!d.texto && !d.arquivos?.length && !d.digitalizado)) return;
  if (folhaAberta()) fecharFolha();
  abrirRecebido(d, {
    // "Perguntar": coloca na caixa para o usuário escrever o pedido
    perguntar: async (texto) => {
      const t = String(texto || '').trim();
      if (t) entrada.value = entrada.value ? `${entrada.value}\n${t}` : t;
      ajustarAltura();
      await anexarRecebidos(d);
      entrada.focus();
    },
    // uma das ações prontas: monta o pedido e envia
    enviar: async (pedido) => {
      if (estado.gerando) return aviso('Espere a resposta atual terminar');
      await anexarRecebidos(d);
      entrada.value = '';
      ajustarAltura();
      enviar(pedido);
    },
  });
}

/* ------------------------------ área de transferência ------------------------------ */

let clipAtual = null;
/** Ao abrir/voltar ao app: se tem algo novo copiado, oferece colar (sem ler antes: o Android avisa quando um app lê). */
async function verificarAreaTransferencia() {
  if (!sistemaNativo || estado.gerando) return;
  const info = await Sistema.areaInfo().catch(() => null);
  const chip = $('chipColar');
  if (!info?.tem || !['texto', 'imagem'].includes(info.tipo) || !info.quando || info.quando === cfg.clipVisto || Date.now() - info.quando > 15 * 60e3) {
    chip.hidden = true;
    return;
  }
  clipAtual = info;
  $('colarAgora').innerHTML = `${ICONES.colar}<span>${info.tipo === 'imagem' ? 'Colar a imagem que você copiou' : 'Colar o texto que você copiou'}</span>`;
  chip.hidden = false;
}
async function colarAreaTransferencia() {
  $('chipColar').hidden = true;
  if (clipAtual) { cfg.clipVisto = clipAtual.quando; salvarCfg(); }
  if (!sistemaNativo) {
    const t = await navigator.clipboard?.readText?.().catch(() => '');
    if (t) { entrada.value += t; ajustarAltura(); }
    return;
  }
  try {
    const r = await Sistema.areaLer();
    if (r.texto) {
      const ini = entrada.selectionStart ?? entrada.value.length;
      entrada.value = entrada.value.slice(0, ini) + r.texto + entrada.value.slice(entrada.selectionEnd ?? ini);
      ajustarAltura();
      entrada.focus();
    } else if (r.arquivo) {
      pendentes.push(await anexos.preparar(await arquivoComoFile(r.arquivo, r.nome, r.mime)));
      desenharAnexos();
    }
  } catch (e) {
    aviso(e.message, 4000);
  }
}
$('colarAgora').onclick = colarAreaTransferencia;
$('colarFechar').onclick = () => { $('chipColar').hidden = true; if (clipAtual) { cfg.clipVisto = clipAtual.quando; salvarCfg(); } };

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
// colar imagem pelo teclado (área de transferência do Gboard/Samsung): vira anexo
entrada.addEventListener('paste', async (e) => {
  const arquivos = [...(e.clipboardData?.files || [])];
  if (!arquivos.length) return;
  e.preventDefault();
  for (const f of arquivos) {
    try { pendentes.push(await anexos.preparar(f)); } catch (er) { aviso(er.message, 4000); }
  }
  desenharAnexos();
});
entrada.addEventListener('focus', () => verificarAreaTransferencia());
entrada.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(entrada.value); }
});
$('btnEnviar').onclick = () => (estado.gerando ? motor.parar() : enviar(entrada.value));

$('btnMic').onclick = async () => {
  const btn = $('btnMic');
  if (estaOuvindo()) { await pararDeOuvir(); return; }
  if (cfg.ditado === 'gemma') {
    if (gravacao.resolver) return gravacao.parar();
    btn.classList.add('ouvindo');
    const antes = entrada.value.trim();
    const t = await ditarComGemma();
    btn.classList.remove('ouvindo');
    if (t) {
      entrada.value = antes ? `${antes} ${t}` : t;
      ajustarAltura();
      if (cfg.enviarAoFalar && !estado.gerando) { estado.perguntouFalando = true; enviar(entrada.value); }
    }
    return;
  }
  calar();
  const antes = entrada.value.trim();
  const marcar = (on) => { btn.classList.toggle('ouvindo', on); $('orbe').classList.toggle('ouvindo', on); pipo.sentir(on ? 'ouvindo' : 'neutro'); };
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

ouvirEvento('modelo', () => { atualizarTopo(); if (pendentes.length) desenharAnexos(); });
ouvirEvento('ajustes', (campo) => { if (['modo', 'profundidade'].includes(campo)) atualizarModo(); });
ouvirEvento('searxng', atualizarModo);
ouvirEvento('baixou', (id) => {
  // primeiro modelo baixado: já fica em uso e carrega
  if (!cfg.modelo || cfg.modelo === id) trocarModelo(id);
  else if (!atual.mensagens.length) boasVindas();
});

// arquivos de modelos trocados no catálogo: apaga a versão velha
import('./modelos.js').then(({ ARQUIVOS_ANTIGOS }) => { for (const a of ARQUIVOS_ANTIGOS || []) motor.apagarArquivo(a); }).catch(() => {});
// o modelo escolhido saiu do catálogo (ex.: MiniCPM5): passa para um que esteja baixado, preferindo os leves
(async () => {
  if (acharModelo(cfg.modelo)) return;
  const lista = [...todosModelos().filter((m) => m.leve), ...todosModelos().filter((m) => !m.leve)];
  for (const m of lista) if ((await motor.baixado(m)) > 0) { cfg.modelo = m.id; salvarCfg(); atualizarTopo?.(); return; }
})().catch(() => {});

// voltar do Android: fecha folha/gaveta; no chat, para a fala/geração; senão minimiza
if (motor.nativo) {
  App.addListener('backButton', () => {
    if (folhaAberta()) return voltarFolha();
    if (leitorAberto()) return fecharLeitor();
    if (videoAbertoAgora()) return fecharVideo();
    if (gavetaAberta()) return fecharGaveta();
    if (estaOuvindo()) return pararDeOuvir();
    if (estado.gerando) return motor.parar();
    App.minimizeApp();
  });
}

// ao voltar para o app (ex.: vindo do Termux): confere o SearXNG e atualiza o painel
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { verificarAreaTransferencia(); notasMod.sincronizar().catch(() => {}); }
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
  // sempre começa na tela inicial (as conversas ficam no menu lateral)
  redesenhar();
  dl.retomar();
  await aparelho();
  if (!cfg.introVista) abrirPrimeirosPassos();
  // atualização nova no GitHub? avisa numa faixa acima da caixa de texto
  setTimeout(async () => {
    const r = await verificarAoAbrir();
    if (!r) return;
    $('avisoAtualizacaoTxt').textContent = `Nova versão do AuGPT: ${r.nova.versao}`;
    $('avisoAtualizacao').hidden = false;
  }, 4000);
  if (sistemaNativo) {
    Sistema.addListener('compartilhado', (d) => { Sistema.compartilhadoPegar().catch(() => {}); receberCompartilhado(d); });
    // notificação de lembrete / resumo do dia → tela de notas
    Sistema.addListener('abrirTela', (d) => { Sistema.telaPegar().catch(() => {}); abrirTelaPedida(d); });
    Sistema.telaPegar().then(abrirTelaPedida).catch(() => {});
    notasMod.sincronizar().catch(() => {});
    Sistema.compartilhadoPegar().then(receberCompartilhado).catch(() => {});
    verificarAreaTransferencia();
  }
  pipo.iniciar();
  if (sistemaNativo) rotinas.reagendarTodas().catch(() => {});
  if (cfg.searxng !== 'off') prepararSearxng();
  // a pesquisa melhorada (se baixada) já fica pronta para a primeira pergunta
  embeddings.preCarregar().catch((e) => console.warn('[embeddings]', e));
  // carrega o modelo em segundo plano para a primeira pergunta não esperar
  const m = modeloAtual();
  if (m && (await motor.baixado(m))) garantirModelo().catch((e) => aviso(e.message));
})();

export { abrirGaveta };
