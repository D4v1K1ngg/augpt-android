/**
 * Busca de mídia: fotos e momentos de vídeos pelo SENTIDO ("cachorro na praia", "final da partida").
 * Com o EmbeddingGemma 2 baixado tudo usa ele (entende português, vê vídeo e ouve o som); sem ele, as
 * fotos ainda funcionam com o MobileCLIP (em inglês). Nada sai do celular.
 */
import { Capacitor } from '@capacitor/core';
import { $, aviso, ICONES, ouvir as ouvirEvento } from '../estado.js';
import { esc } from '../md.js';
import * as visao from '../visao.js';
import * as ferramentas from '../ferramentas.js';
import * as emb2 from '../emb2.js';
import { abrirFolha, redesenharFolha, folhaAberta, paginaAtual } from './folha.js';

const F = ferramentas.Ferramentas;
const url = (c) => (ferramentas.nativo && c?.startsWith('/') ? Capacitor.convertFileSrc(`file://${c}`) : c);
const dur = (ms) => { const s = Math.round(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const nota = (n) => n.toFixed(2).replace('.', ',');

let aba = 'fotos';
let progressoFotos = null;
const progressoVideos = {}; // id → { feitas, total }
let ouvintes = false;
let ultimaBusca = '';
let anexarFn = null;

async function ouvirNativo() {
  if (ouvintes || !ferramentas.nativo) return;
  ouvintes = true;
  await F.addListener('galeriaProgresso', (p) => {
    progressoFotos = p.fim ? null : p;
    if (p.erro) aviso(`Fotos: ${p.erro}`, 5000);
    if (p.fim && !p.erro) aviso(`Fotos prontas: ${p.feitas}`, 3000);
    if (!naTela()) return;
    const barra = $('galBarra');
    if (barra && !p.fim && p.total) {
      barra.style.width = `${(p.feitas / p.total) * 100}%`;
      $('galProgresso').textContent = `Lendo as fotos: ${p.feitas} de ${p.total}`;
    } else redesenharFolha();
  });
  await F.addListener('momentosProgresso', (p) => {
    if (p.fim) {
      delete progressoVideos[p.id];
      if (p.erro) aviso(`Vídeo: ${p.erro}`, 5000);
    } else progressoVideos[p.id] = p;
    atualizarVideoAberto(p);
    if (!naTela()) return;
    const t = document.querySelector(`.vid-card[data-id="${p.id}"] .vid-estado`);
    if (t && !p.fim) t.textContent = `Lendo ${Math.round((p.feitas / p.total) * 100)}%`;
    else redesenharFolha();
  });
}

const naTela = () => folhaAberta() && paginaAtual() === pagina;

/* ------------------------------ cabeçalho: o modelo ------------------------------ */

function chipModelo(e) {
  if (e.instalado) return `<div class="mid-chip"><i class="ponto ok"></i>EmbeddingGemma 2${e.processador ? ' · processador' : ' · GPU'}</div>`;
  return `<div class="mid-chip"><i class="ponto"></i>${(emb2.baixando() ? 'Baixando EmbeddingGemma 2' : 'EmbeddingGemma 2 não baixado')}</div>`;
}

function cartaoBaixar(curto = false) {
  const p = emb2.progresso();
  if (emb2.baixando() && p) {
    const pct = p.total ? (p.bytes / p.total) * 100 : 0;
    return `<div class="mid-cartao col">
      <b>Baixando o EmbeddingGemma 2</b>
      <div class="dl"><div class="barra"><i id="emb2Barra" style="width:${pct.toFixed(1)}%"></i></div><span class="progresso-txt" id="emb2Txt">${esc(emb2.textoProgresso())}</span></div>
      <div class="dl-botoes">${p.estado === 'pausado' ? '<button class="botao pequeno" data-emb2="continuar" type="button">▶ Continuar</button>' : '<button class="botao pequeno secundario" data-emb2="pausar" type="button">❚❚ Pausar</button>'}<button class="botao pequeno perigo" data-emb2="cancelar" type="button">Cancelar</button></div>
    </div>`;
  }
  return `<div class="mid-cartao destaque">
    <span class="badge b-azul">${ICONES.faisca || ICONES.imagem}</span>
    <div><b>EmbeddingGemma 2</b><small>${curto ? 'Precisa dele para achar momentos nos vídeos.' : 'Entende português, vê fotos e vídeos e ouve o som. Tudo no celular.'} ${emb2.TAMANHO_MB} MB.</small></div>
    <button class="botao pequeno" data-emb2="baixar" type="button">Baixar</button>
  </div>`;
}

/* ------------------------------ fotos ------------------------------ */

async function abaFotos(e) {
  const clipOk = await visao.instalado();
  if (!e.instalado && !clipOk) return cartaoBaixar();
  const st = ferramentas.nativo ? await F.galeriaEstado().catch(() => ({})) : { permitido: true, indexadas: 128, total: 140, motor: e.instalado ? 'eg2' : 'clip' };
  const aviso2 = !e.instalado ? `${cartaoBaixar()}<p class="ajuda">Por enquanto as fotos usam o MobileCLIP (entende melhor inglês).</p>` : '';
  if (!st.permitido) {
    return `${aviso2}<div class="mid-cartao"><div><b>Acesso às fotos</b><small>O AuGPT lê cada foto no celular para achar pelo conteúdo.</small></div><button class="botao pequeno" id="galPermitir" type="button">Permitir</button></div>`;
  }
  const lendo = progressoFotos || st.trabalhando;
  const total = progressoFotos?.total || st.total || 0;
  const feitas = progressoFotos?.feitas ?? st.indexadas;
  const pct = total > 0 ? Math.min(100, (feitas / total) * 100) : 0;
  return `${aviso2}
    <div class="mid-cartao col">
      <div class="linha"><b>${st.indexadas} ${st.indexadas === 1 ? 'foto lida' : 'fotos lidas'}${total > 0 ? ` de ${total}` : ''}</b>
        ${lendo ? '<button class="botao pequeno secundario" id="galParar" type="button">Pausar</button>' : `<button class="botao pequeno ${st.indexadas >= total && total > 0 ? 'secundario' : ''}" id="galIndexar" type="button">${st.indexadas ? 'Atualizar' : 'Ler as fotos'}</button>`}</div>
      ${lendo || (total && st.indexadas < total) ? `<div class="barra"><i id="galBarra" style="width:${pct.toFixed(1)}%"></i></div>` : ''}
      <small id="galProgresso">${lendo ? `Lendo as fotos: ${feitas} de ${total || '…'}` : st.indexadas ? 'As mais novas primeiro. Dá para usar o app enquanto lê.' : 'Leva alguns minutos na primeira vez. Dá para usar o app enquanto isso.'}</small>
    </div>
    ${st.indexadas ? `<div class="mid-busca">${ICONES.lupa || ''}<input id="galBusca" type="search" placeholder="Descreva a foto: “recibo do mercado”" value="${esc(ultimaBusca)}" enterkeyhint="search"></div>
      <div id="galResultados"></div>` : ''}
    ${st.indexadas ? '<div class="mid-rodape"><button class="botao pequeno perigo fantasma" id="galApagar" type="button">Apagar o índice das fotos</button></div>' : ''}`;
}

/** Busca e desenha a grade de resultados (usado na tela e no cartão do chat). */
export async function resultadosGaleria(el, busca, { anexar, parecidaCom } = {}) {
  if (anexar) anexarFn = anexar;
  el.innerHTML = '<p class="ajuda">Procurando…</p>';
  if (!ferramentas.nativo) { el.innerHTML = demoFotos(); ligarFotos(el, []); return; }
  const e = await emb2.estado();
  const st = await F.galeriaEstado().catch(() => ({}));
  if (!e.instalado && !(await visao.instalado())) {
    el.innerHTML = '<p class="acao-aviso">A busca nas fotos usa o EmbeddingGemma 2. Baixe em Explorar → Galeria.</p>';
    return;
  }
  if (!st.permitido || !st.indexadas) {
    el.innerHTML = `<p class="acao-aviso">${st.permitido ? 'As fotos ainda não foram lidas.' : 'Preciso de permissão para ver as fotos.'}</p><div class="botoes"><button class="botao pequeno" type="button">Configurar a galeria</button></div>`;
    el.querySelector('button').onclick = () => abrirGaleria();
    return;
  }
  try {
    let r;
    if (parecidaCom != null) r = await F.galeriaBuscar({ parecidaCom, k: 18 });
    else if (st.motor === 'eg2') r = await F.galeriaBuscar({ texto: busca, k: 24 });
    else r = await F.galeriaBuscar({ ids: await visao.idsTexto(await consultaEmIngles(busca)), k: 24 });
    const fotos = Array.from(r.fotos || []);
    const melhor = fotos[0]?.nota || 0;
    // as que estão perto da melhor (as notas ficam próximas umas das outras)
    const margem = st.motor === 'eg2' ? 0.08 : 0.04;
    const boas = fotos.filter((f, i) => i < 6 || f.nota >= melhor - margem).slice(0, 18);
    if (!boas.length) { el.innerHTML = '<p class="ajuda">Nada parecido.</p>'; return; }
    el.innerHTML = `<div class="grade-fotos">${boas.map((f) => `<button class="foto-gal" data-id="${f.id}" type="button"><img src="${esc(url(f.miniatura))}" alt="" loading="lazy"><small>${nota(f.nota)}</small></button>`).join('')}</div>`;
    ligarFotos(el, boas);
  } catch (err) {
    el.innerHTML = `<p class="acao-aviso">Não deu para buscar: ${esc(err.message)}</p>`;
  }
}

function demoFotos() {
  const cores = ['#6b8f71', '#c98b5b', '#5b7fc9', '#a35bc9', '#c9c25b', '#5bc9b5'];
  return `<div class="grade-fotos">${cores.map((c, i) => `<button class="foto-gal" data-id="${i}" type="button" style="background:${c}"><small>${nota(0.42 - i * 0.03)}</small></button>`).join('')}</div>`;
}

function ligarFotos(el, fotos) {
  el.querySelectorAll('.foto-gal').forEach((b) => {
    b.onclick = () => verFoto(fotos.find((x) => String(x.id) === b.dataset.id) || { id: Number(b.dataset.id), miniatura: '' });
  });
}

/** Mostra a foto grande com as ações: abrir, mandar no chat, parecidas. */
async function verFoto(f) {
  const v = document.createElement('div');
  v.className = 'visor-midia';
  v.innerHTML = `<button class="icone fechar" type="button" aria-label="Fechar">${ICONES.fechar || '×'}</button>
    <img src="${esc(url(f.miniatura))}" alt="">
    <div class="visor-botoes">
      <button class="botao secundario" data-v="abrir" type="button">Abrir na galeria</button>
      <button class="botao secundario" data-v="parecidas" type="button">Parecidas</button>
      <button class="botao" data-v="chat" type="button">Mandar no chat</button>
    </div>`;
  document.body.append(v);
  if (ferramentas.nativo) F.galeriaCopiar({ id: f.id }).then((r) => { v.querySelector('img').src = url(r.caminho); f.copia = r; }).catch(() => {});
  v.onclick = async (e) => {
    const b = e.target.closest('[data-v]');
    if (e.target.closest('.fechar') || e.target === v) return v.remove();
    if (!b) return;
    if (b.dataset.v === 'abrir') F.galeriaAbrir({ id: f.id }).catch((er) => aviso(er.message));
    if (b.dataset.v === 'parecidas') {
      v.remove();
      const r = $('galResultados');
      if (r) { $('galBusca').value = ''; resultadosGaleria(r, '', { parecidaCom: f.id }); }
    }
    if (b.dataset.v === 'chat') {
      v.remove();
      if (anexarFn) anexarFn(f);
      else window.dispatchEvent(new CustomEvent('augpt-anexar-foto', { detail: f }));
    }
  };
}

/** Em inglês o MobileCLIP entende bem melhor: traduz offline (se der) e monta a frase. */
async function consultaEmIngles(q) {
  let en = q;
  try {
    const r = await ferramentas.traduzir(q, 'en', 'pt');
    if (r?.texto && ferramentas.nativo) en = r.texto;
  } catch { /* fica em português */ }
  return `a photo of ${en.replace(/^(a |an |the )?(photo|picture|image) of /i, '')}`;
}

/* ------------------------------ vídeos ------------------------------ */

async function abaVideos(e) {
  if (!e.instalado) return cartaoBaixar(true);
  const vids = ferramentas.nativo ? Array.from((await F.momentosLista().catch(() => ({ videos: [] }))).videos || []) : DEMO_VIDEOS;
  return `<p class="ajuda">Descreva o momento (“o gol”, “quando ele ri”, “final da partida”) e o AuGPT acha o trecho. Ele olha os quadros e ouve o som.</p>
    <div class="vid-grade">
      <button class="vid-card novo" id="vidNovo" type="button"><span>+</span><small>Adicionar vídeo</small></button>
      ${vids.map((v) => {
        const p = progressoVideos[v.id];
        const est = p ? `Lendo ${Math.round((p.feitas / p.total) * 100)}%` : v.indexado ? '' : 'Ainda não lido';
        return `<button class="vid-card" data-id="${esc(v.id)}" type="button">
          <span class="vid-capa"><img src="${esc(url(v.capa))}" alt="" loading="lazy"><em>${dur(v.duracao)}</em></span>
          <small class="vid-nome">${esc(v.nome)}</small>${est ? `<small class="vid-estado">${est}</small>` : ''}
        </button>`;
      }).join('')}
    </div>`;
}

const DEMO_VIDEOS = [{ id: 'v1', nome: 'VID-20261208-WA0012.mp4', duracao: 82000, capa: '', indexado: true, video: '' }];

/* ------------------------------ página ------------------------------ */

const pagina = {
  titulo: 'Busca de mídia',
  aoSair() { desligar?.(); desligar = null; },
  async desenhar(el) {
    await ouvirNativo();
    const e = await emb2.estado();
    const corpo = aba === 'fotos' ? await abaFotos(e) : await abaVideos(e);
    el.innerHTML = `${chipModelo(e)}
      <div class="segmentado mid-abas"><button type="button" data-aba="fotos" class="${aba === 'fotos' ? 'sel' : ''}">Fotos</button><button type="button" data-aba="videos" class="${aba === 'videos' ? 'sel' : ''}">Momentos nos vídeos</button></div>
      <div class="mid-corpo">${corpo}</div>
      ${e.instalado ? '<div class="mid-rodape"><button class="botao pequeno perigo fantasma" id="emb2Apagar" type="button">Apagar o EmbeddingGemma 2 (485 MB)</button></div>' : ''}`;

    el.querySelector('.mid-abas').onclick = (ev) => {
      const b = ev.target.closest('[data-aba]');
      if (b && b.dataset.aba !== aba) { aba = b.dataset.aba; redesenharFolha(); }
    };
    el.onclick = async (ev) => {
      const b = ev.target.closest('[data-emb2]');
      if (!b) return;
      try { await emb2[b.dataset.emb2](); } catch (er) { aviso(er.message, 5000); }
      redesenharFolha();
    };
    $('emb2Apagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar o EmbeddingGemma 2? A busca volta para o MobileCLIP e os vídeos param de ser pesquisáveis.')) return;
      await emb2.apagar();
      redesenharFolha();
    });

    // fotos
    $('galPermitir')?.addEventListener('click', async () => { await F.galeriaPermissao().catch(() => {}); redesenharFolha(); });
    $('galIndexar')?.addEventListener('click', async () => { try { await F.galeriaIndexar(); progressoFotos = { feitas: 0, total: 0 }; redesenharFolha(); } catch (er) { aviso(er.message); } });
    $('galParar')?.addEventListener('click', async () => { await F.galeriaParar(); progressoFotos = null; setTimeout(redesenharFolha, 600); });
    $('galApagar')?.addEventListener('click', async () => { if (confirm('Apagar o índice das fotos? (as fotos não são apagadas)')) { await F.galeriaApagar(); redesenharFolha(); } });
    const busca = $('galBusca');
    if (busca) {
      let espera;
      const fazer = () => { ultimaBusca = busca.value.trim(); if (ultimaBusca) resultadosGaleria($('galResultados'), ultimaBusca); };
      busca.onkeydown = (k) => { if (k.key === 'Enter') { clearTimeout(espera); fazer(); busca.blur(); } };
      // busca enquanto digita
      busca.oninput = () => { clearTimeout(espera); espera = setTimeout(fazer, e.instalado ? 450 : 900); };
      if (ultimaBusca) fazer();
    }

    // vídeos
    $('vidNovo')?.addEventListener('click', async () => {
      if (!ferramentas.nativo) return aviso('Funciona no app instalado.');
      try {
        aviso('Copiando o vídeo…', 2500);
        const v = await F.momentosEscolher();
        abrirVideo(v);
        redesenharFolha();
      } catch (er) { if (!/cancel/i.test(er.message)) aviso(er.message, 5000); }
    });
    el.querySelectorAll('.vid-card[data-id]').forEach((c) => {
      c.onclick = async () => {
        const lista = ferramentas.nativo ? Array.from((await F.momentosLista()).videos || []) : DEMO_VIDEOS;
        const v = lista.find((x) => x.id === c.dataset.id);
        if (v) abrirVideo(v);
      };
    });

    // progresso do download ao vivo
    desligar?.();
    desligar = ouvirEvento('emb2', () => {
      if (!naTela()) return;
      const p = emb2.progresso();
      const barra = $('emb2Barra');
      if (barra && p && (p.estado === 'baixando' || p.estado === 'esperando')) {
        barra.style.width = `${p.total ? (p.bytes / p.total) * 100 : 0}%`;
        $('emb2Txt').textContent = emb2.textoProgresso();
      } else redesenharFolha();
    });
  },
};
let desligar = null;

export function abrirGaleria(qual) {
  if (qual) aba = qual;
  abrirFolha(pagina);
}

/* ------------------------------ tela de um vídeo ------------------------------ */

let videoAberto = null; // { v, raiz, resultados, sel, k }

function atualizarVideoAberto(p) {
  const a = videoAberto;
  if (!a || a.v.id !== p.id) return;
  if (p.fim) {
    if (!p.erro) { a.v.indexado = true; desenharVideo(); }
    return;
  }
  const barra = a.raiz.querySelector('.vm-ler .barra i');
  if (barra) barra.style.width = `${(p.feitas / p.total) * 100}%`;
  const t = a.raiz.querySelector('.vm-ler small');
  if (t) t.textContent = `Lendo o vídeo: ${dur(p.feitas * 2000)} de ${dur(p.total * 2000)}`;
}

function desenharVideo() {
  const a = videoAberto;
  const v = a.v;
  const lendo = progressoVideos[v.id];
  const painel = a.raiz.querySelector('.vm-painel');
  if (!v.indexado) {
    painel.innerHTML = `<div class="vm-ler">
      <b>${lendo ? 'Lendo o vídeo…' : 'Este vídeo ainda não foi lido'}</b>
      ${lendo ? `<div class="barra"><i style="width:${(lendo.feitas / lendo.total) * 100}%"></i></div><small>Lendo o vídeo…</small><button class="botao pequeno secundario" data-vm="parar" type="button">Pausar</button>`
        : `<small>O AuGPT olha cada trecho de 2 s (imagem e som). Leva mais ou menos o tempo do vídeo.</small><button class="botao" data-vm="ler" type="button">Ler o vídeo</button>`}
    </div>`;
    return;
  }
  painel.innerHTML = `
    <div class="vm-busca"><div class="mid-busca">${ICONES.lupa || ''}<input id="vmBusca" type="search" placeholder="Descreva o momento" value="${esc(a.busca || '')}" enterkeyhint="search"></div>
      <div class="vm-k" title="Quantos resultados">${[3, 5, 10].map((k) => `<button type="button" data-k="${k}" class="${a.k === k ? 'sel' : ''}">${k}</button>`).join('')}</div></div>
    <div class="vm-resultados">${(a.resultados || []).map((m, i) => `<button class="vm-res ${a.sel === i ? 'sel' : ''}" data-i="${i}" type="button">
        <img src="${esc(url(m.quadro))}" alt=""><span class="vm-nota">${nota(m.nota)}</span><span class="vm-tempo">${dur(m.inicio)} – ${dur(m.fim)}</span></button>`).join('')}</div>
    ${a.resultados && !a.resultados.length ? '<p class="ajuda">Nada parecido.</p>' : ''}
    ${a.sel != null ? '<button class="botao largo" data-vm="clipe" type="button">Salvar este clipe</button>' : ''}`;
  const inp = a.raiz.querySelector('#vmBusca');
  let espera;
  const fazer = async () => {
    a.busca = inp.value.trim();
    if (!a.busca) return;
    try {
      const r = ferramentas.nativo ? await F.momentosBuscar({ id: v.id, texto: a.busca, k: a.k }) : { momentos: [0, 1, 2].map((i) => ({ inicio: 26000 + i * 2000, fim: 28000 + i * 2000, nota: 0.42 - i * 0.02, quadro: '' })) };
      a.resultados = Array.from(r.momentos || []).sort((x, y) => y.nota - x.nota);
      a.sel = a.resultados.length ? 0 : null;
      desenharVideo();
      if (a.sel != null) tocar(a.resultados[0]);
    } catch (er) { aviso(er.message, 5000); }
  };
  inp.onkeydown = (k) => { if (k.key === 'Enter') { clearTimeout(espera); fazer(); inp.blur(); } };
  inp.oninput = () => { clearTimeout(espera); espera = setTimeout(fazer, 600); };
}

function tocar(m) {
  const vid = videoAberto?.raiz.querySelector('video');
  if (!vid || !m) return;
  vid.currentTime = m.inicio / 1000;
  videoAberto.fimTrecho = m.fim / 1000;
  vid.play().catch(() => {});
  // marca o trecho na linha do tempo
  const t = videoAberto.raiz.querySelector('.vm-trecho');
  const total = videoAberto.v.duracao || 1;
  if (t) { t.style.left = `${(m.inicio / total) * 100}%`; t.style.width = `${((m.fim - m.inicio) / total) * 100}%`; t.hidden = false; }
}

function abrirVideo(v) {
  fecharVideo();
  const raiz = document.createElement('div');
  raiz.className = 'video-momentos';
  raiz.innerHTML = `<header class="mg-barra"><button class="icone" data-vm="fechar" type="button" aria-label="Voltar">${ICONES.voltar}</button>
      <div class="mg-titulo"><b>${esc(v.nome)}</b><small>${dur(v.duracao)}</small></div>
      <button class="icone" data-vm="apagar" type="button" aria-label="Apagar">${ICONES.lixo}</button></header>
    <div class="vm-player"><video src="${esc(url(v.video))}" playsinline controls preload="metadata"></video>
      <div class="vm-linha"><i class="vm-trecho" hidden></i></div></div>
    <div class="vm-painel"></div>`;
  document.body.append(raiz);
  videoAberto = { v, raiz, k: 5, resultados: null, sel: null };
  const vid = raiz.querySelector('video');
  // toca só o trecho escolhido
  vid.addEventListener('timeupdate', () => { const f = videoAberto?.fimTrecho; if (f && vid.currentTime >= f) { vid.pause(); videoAberto.fimTrecho = null; } });
  raiz.addEventListener('click', async (e) => {
    const a = videoAberto;
    const r = e.target.closest('.vm-res');
    if (r) { a.sel = Number(r.dataset.i); desenharVideo(); tocar(a.resultados[a.sel]); return; }
    const k = e.target.closest('[data-k]');
    if (k) { a.k = Number(k.dataset.k); desenharVideo(); if (a.busca) a.raiz.querySelector('#vmBusca').dispatchEvent(new Event('input')); return; }
    const b = e.target.closest('[data-vm]');
    if (!b) return;
    const acao = b.dataset.vm;
    try {
      if (acao === 'fechar') fecharVideo();
      if (acao === 'ler') { await F.momentosIndexar({ id: v.id }); progressoVideos[v.id] = { feitas: 0, total: Math.ceil(v.duracao / 2000) }; desenharVideo(); }
      if (acao === 'parar') { await F.momentosParar(); delete progressoVideos[v.id]; setTimeout(desenharVideo, 500); }
      if (acao === 'clipe') {
        const m = a.resultados[a.sel];
        b.disabled = true;
        b.textContent = 'Salvando…';
        const res = ferramentas.nativo ? await F.momentosClipe({ id: v.id, inicio: m.inicio, fim: m.fim }) : { onde: 'Filmes/AuGPT' };
        aviso(`Clipe salvo em ${res.onde}`, 4000);
        b.disabled = false;
        b.textContent = 'Salvar este clipe';
      }
      if (acao === 'apagar') {
        if (!confirm('Tirar este vídeo do AuGPT? (o original na galeria continua)')) return;
        if (ferramentas.nativo) await F.momentosApagar({ id: v.id });
        fecharVideo();
        if (naTela()) redesenharFolha();
      }
    } catch (er) { aviso(er.message, 5000); b.disabled = false; }
  });
  desenharVideo();
  // vídeo novo: já começa a ler
  if (!v.indexado && !progressoVideos[v.id] && ferramentas.nativo) F.momentosIndexar({ id: v.id }).then(() => { progressoVideos[v.id] = { feitas: 0, total: Math.ceil(v.duracao / 2000) }; desenharVideo(); }).catch((er) => aviso(er.message, 5000));
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: { video: true } }));
}

export const videoAbertoAgora = () => !!videoAberto;

export function fecharVideo() {
  if (!videoAberto) return;
  videoAberto.raiz.querySelector('video')?.pause();
  videoAberto.raiz.remove();
  videoAberto = null;
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: null }));
}

// teste no navegador
if (!ferramentas.nativo) window.__abrirVideo = abrirVideo;
