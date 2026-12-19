/**
 * Leitor de mangá: abre um capítulo (imagens, CBZ/ZIP ou PDF), traduz cada página e escreve a
 * tradução dentro dos balões. Traduz a página inteira (não só o que aparece na tela) e já
 * prepara as próximas enquanto você lê.
 */
import { $, aviso, cfg, salvarCfg, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as M from '../manga.js';
import { nativo, Ferramentas } from '../ferramentas.js';
import { abrirFolha, fecharFolha, redesenharFolha } from './folha.js';

let garantirModelo = null;
let nomeModelo = () => '';
export function configurarManga(opcoes) {
  garantirModelo = opcoes.garantirModelo;
  nomeModelo = opcoes.nomeModelo || nomeModelo;
}

const IDIOMAS = [['en', 'Inglês'], ['ja', 'Japonês'], ['ko', 'Coreano'], ['zh', 'Chinês']];
const JEITOS = [['rapido', 'Rápida', 'Offline, na hora'], ['caprichado', 'Caprichada', 'Com o modelo de IA: mais natural, mais lenta']];
const idioma = () => cfg.mangaIdioma || 'en';
const jeito = () => cfg.mangaJeito || 'rapido';

/* ------------------------------ biblioteca de capítulos ------------------------------ */

function segmentado(campo, itens, atual) {
  return `<div class="segmentado" data-campo="${campo}">${itens.map(([v, n]) => `<button type="button" data-v="${v}" class="${v === atual ? 'sel' : ''}">${n}</button>`).join('')}</div>`;
}

const paginaInicio = {
  titulo: 'Mangá',
  desenhar(el) {
    const caps = M.capitulos();
    el.innerHTML = `
      <div class="mg-capa">
        <span class="badge b-rosa">${ICONES.livro}</span>
        <div><b>Tradução dentro dos balões</b><small>Abra um capítulo e leia em português. Traduz a página inteira e já prepara as próximas.</small></div>
      </div>
      <button class="botao largo" id="mgAbrir" type="button">+ Abrir capítulo</button>
      <p class="sx-nota" id="mgEstado">Imagens, CBZ, ZIP ou PDF. Dá também para compartilhar uma página do navegador com o AuGPT.</p>
      <div class="mg-bolha">
        <div><b>Bolha flutuante</b><small>Traduz a tela de qualquer app: navegador, Reddit, apps de mangá. 1 toque traduz, segurar arrasta, 2 toques abrem os ajustes. Toque na tradução para voltar ao original.</small></div>
        <button class="botao secundario" id="mgBolha" type="button">Ligar bolha</button>
      </div>
      <h3>Idioma do mangá</h3>
      ${segmentado('mangaIdioma', IDIOMAS, idioma())}
      <h3>Tradução</h3>
      ${segmentado('mangaJeito', JEITOS, jeito())}
      <p class="sx-nota">${jeito() === 'caprichado' ? `Usa o modelo em uso${nomeModelo() ? ` (${esc(nomeModelo())})` : ''}: entende o contexto da página. Alguns segundos por página.` : 'Tradutor offline do celular: rápido, um pouco literal. Na primeira vez baixa o idioma (~30 MB).'}</p>
      ${caps.length ? `<h3>Capítulos</h3><div class="mg-lista">${caps.map((c) => `
        <div class="mg-item" data-cap="${esc(c.id)}">
          <img src="${esc(M.urlDe(c.paginas[0]))}" alt="" loading="lazy">
          <div class="mg-info"><b>${esc(c.titulo)}</b><small>${c.paginas.length} página${c.paginas.length > 1 ? 's' : ''}${c.ultima ? ` · parou na ${c.ultima + 1}` : ''}</small></div>
          <button class="icone" data-apagar="${esc(c.id)}" type="button" aria-label="Apagar">${ICONES.lixo}</button>
        </div>`).join('')}</div>` : ''}`;
    el.querySelectorAll('.segmentado').forEach((s) => {
      s.onclick = (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        cfg[s.dataset.campo] = b.dataset.v;
        salvarCfg();
        if (s.dataset.campo === 'mangaIdioma' && nativo) Ferramentas.mangaBolhaEstado().then((e) => { if (e.ativo) Ferramentas.mangaBolha({ ligar: true, idioma: b.dataset.v }); }).catch(() => {});
        redesenharFolha();
      };
    });
    $('mgAbrir').onclick = escolherCapitulo;
    configurarBotaoBolha();
    el.querySelector('.mg-lista')?.addEventListener('click', async (e) => {
      const ap = e.target.closest('[data-apagar]');
      if (ap) {
        if (!confirm('Apagar este capítulo do celular?')) return;
        await M.apagar(ap.dataset.apagar);
        return redesenharFolha();
      }
      const it = e.target.closest('[data-cap]');
      if (it) lerCapitulo(M.capitulo(it.dataset.cap));
    });
  },
};

/* ------------------------------ bolha flutuante ------------------------------ */

async function configurarBotaoBolha() {
  const b = $('mgBolha');
  if (!b) return;
  if (!nativo) { b.onclick = () => aviso('A bolha funciona no app instalado.'); return; }
  const est = await Ferramentas.mangaBolhaEstado().catch(() => ({ ativo: false }));
  b.textContent = est.ativo ? 'Desligar bolha' : 'Ligar bolha';
  b.onclick = async () => {
    b.disabled = true;
    try {
      if (est.ativo) {
        await Ferramentas.mangaBolha({ ligar: false });
        aviso('Bolha desligada');
      } else {
        await Ferramentas.mangaBolha({ ligar: true, idioma: idioma() });
        aviso('Bolha ligada: abra o app do mangá e toque nela', 4500);
      }
    } catch (e) {
      if (e.message === 'sobreposicao') aviso('Permita "Sobrepor a outros apps" para o AuGPT e toque em Ligar bolha de novo.', 6000);
      else aviso(e.message, 5000);
    } finally {
      b.disabled = false;
      setTimeout(() => { if ($('mgBolha')) configurarBotaoBolha(); }, 600);
    }
  };
}

export function abrirManga() {
  abrirFolha(paginaInicio);
}

async function escolherCapitulo() {
  if (!nativo) return escolherNoNavegador();
  const est = $('mgEstado');
  const b = $('mgAbrir');
  b.disabled = true;
  try {
    const cap = await M.escolher((t) => { if (est) est.textContent = t; });
    lerCapitulo(cap);
  } catch (e) {
    if (!/cancel/i.test(e.message)) aviso(e.message, 5000);
  } finally {
    if ($('mgAbrir')) $('mgAbrir').disabled = false;
    if (est) est.textContent = 'Imagens, CBZ, ZIP ou PDF.';
  }
}

/** No navegador (teste): imagens escolhidas viram um capítulo só nesta sessão. */
function escolherNoNavegador() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.multiple = true;
  inp.onchange = async () => {
    const fs = [...inp.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!fs.length) return;
    const paginas = fs.map((f) => URL.createObjectURL(f));
    const tamanhos = await Promise.all(paginas.map((u) => new Promise((ok) => { const im = new Image(); im.onload = () => ok({ l: im.naturalWidth, a: im.naturalHeight }); im.onerror = () => ok({ l: 800, a: 1200 }); im.src = u; })));
    lerCapitulo({ id: `teste${Date.now()}`, titulo: fs[0].name.replace(/\.\w+$/, ''), paginas, tamanhos, ultima: 0 });
  };
  inp.click();
}

/** Do compartilhamento: imagens (ou CBZ/PDF) que chegaram de outro app. */
export async function abrirMangaCom(caminhos) {
  if (!nativo) return aviso('O leitor de mangá funciona no app instalado.');
  aviso('Preparando as páginas…', 3000);
  try {
    lerCapitulo(await M.importarCaminhos(caminhos));
  } catch (e) {
    aviso(e.message, 5000);
  }
}

/* ------------------------------ leitor ------------------------------ */

let leitor = null; // { cap, dados: [], estado: [], mostrarOriginal, fila, atual, obs }

function desenharCamada(el, d) {
  const L = d.largura;
  const pc = (v, t) => `${((v / t) * 100).toFixed(3)}%`;
  // primeiro apaga todos os originais, depois escreve (um balão não cobre o texto do outro)
  const apagas = d.baloes.filter((b) => !b.caixaPropria).flatMap((b) => b.apagar.map((r) => `<i class="mg-apaga" style="left:${pc(r.x, L)};top:${pc(r.y, d.altura)};width:${pc(r.w, L)};height:${pc(r.h, d.altura)};background:${b.fundo}"></i>`));
  const textos = d.baloes.map((b) => `<div class="mg-texto${b.caixaPropria ? ' caixa' : ''}" style="left:${pc(b.area.x, L)};top:${pc(b.area.y, d.altura)};width:${pc(b.area.w, L)};height:${pc(b.area.h, d.altura)};--fs:${((b.fs / L) * 100).toFixed(3)};color:${b.cor};${b.caixaPropria ? `background:${b.fundo};` : ''}" title="${esc(b.original)}">${b.linhas.map(esc).join('<br>')}</div>`);
  el.innerHTML = apagas.join('') + textos.join('');
}

function marcarPagina(i, texto, tipo = '') {
  const s = leitor?.raiz.querySelector(`.mg-pag[data-i="${i}"] .mg-status`);
  if (!s) return;
  s.className = `mg-status ${tipo}`;
  s.innerHTML = texto;
  s.hidden = !texto;
}

async function processar(i, forcar = false) {
  const l = leitor;
  if (!l || l.estado[i] === 'fazendo' || (l.estado[i] === 'pronto' && !forcar)) return;
  l.estado[i] = 'fazendo';
  marcarPagina(i, '<span class="mg-roda"></span> Traduzindo…');
  try {
    const anterior = l.dados[i - 1]?.baloes?.map((b) => b.traducao).join(' / ').slice(0, 600) || '';
    const d = await M.traduzirPagina(l.cap.paginas[i], l.cap.tamanhos?.[i], { idioma: idioma(), jeito: jeito(), garantirModelo, contexto: anterior, forcar });
    if (leitor !== l) return;
    l.dados[i] = d;
    l.estado[i] = 'pronto';
    const camada = l.raiz.querySelector(`.mg-pag[data-i="${i}"] .mg-camada`);
    if (camada) desenharCamada(camada, d);
    marcarPagina(i, d.baloes.length ? '' : 'Sem texto nesta página', d.baloes.length ? '' : 'vazio');
    if (!d.baloes.length) setTimeout(() => marcarPagina(i, ''), 2500);
  } catch (e) {
    if (leitor !== l) return;
    l.estado[i] = 'erro';
    marcarPagina(i, `Não traduziu: ${esc(e.message || String(e))} <button class="botao pequeno secundario" data-refazer="${i}" type="button">Tentar de novo</button>`, 'erro');
  }
}

/** Fila: a página que está na tela primeiro, depois as próximas 3, uma de cada vez. */
async function andarFila() {
  const l = leitor;
  if (!l || l.andando) return;
  l.andando = true;
  try {
    while (leitor === l) {
      const ordem = [l.atual, l.atual + 1, l.atual + 2, l.atual + 3, l.atual - 1].filter((i) => i >= 0 && i < l.cap.paginas.length);
      const prox = ordem.find((i) => !l.estado[i]);
      if (prox === undefined) break;
      await processar(prox);
    }
  } finally {
    l.andando = false;
  }
}

function atualizarTopo() {
  const l = leitor;
  if (!l) return;
  l.raiz.querySelector('.mg-num').textContent = `${l.atual + 1}/${l.cap.paginas.length}`;
  const b = l.raiz.querySelector('[data-mg=alternar]');
  b.textContent = l.mostrarOriginal ? 'Ver tradução' : 'Ver original';
  l.raiz.classList.toggle('original', l.mostrarOriginal);
}

export function lerCapitulo(cap) {
  if (!cap) return;
  fecharFolha();
  fecharLeitor();
  const raiz = document.createElement('div');
  raiz.className = 'leitor-manga';
  raiz.innerHTML = `
    <header class="mg-barra">
      <button class="icone" data-mg="fechar" type="button" aria-label="Voltar">${ICONES.voltar}</button>
      <div class="mg-titulo"><b>${esc(cap.titulo)}</b><small class="mg-num"></small></div>
      <button class="botao pequeno secundario" data-mg="alternar" type="button">Ver original</button>
      <button class="icone" data-mg="menu" type="button" aria-label="Opções">⋯</button>
    </header>
    <div class="mg-paginas">${cap.paginas.map((p, i) => {
      const t = cap.tamanhos?.[i];
      return `<div class="mg-pag" data-i="${i}" style="aspect-ratio:${t?.l || 2} / ${t?.a || 3}">
        <img src="${esc(M.urlDe(p))}" alt="Página ${i + 1}" loading="lazy" decoding="async">
        <div class="mg-camada"></div>
        <div class="mg-status" hidden></div>
      </div>`;
    }).join('')}</div>
    <div class="mg-menu" hidden>
      <b>Idioma do mangá</b>${segmentado('mangaIdioma', IDIOMAS, idioma())}
      <b>Tradução</b>${segmentado('mangaJeito', JEITOS, jeito())}
      <button class="botao secundario" data-mg="refazer" type="button">Traduzir esta página de novo</button>
    </div>`;
  document.body.append(raiz);
  leitor = { cap, raiz, dados: [], estado: [], mostrarOriginal: false, atual: cap.ultima || 0 };
  const l = leitor;

  // página atual = a que ocupa o meio da tela
  const obs = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      const i = Number(e.target.dataset.i);
      if (i === l.atual) continue;
      l.atual = i;
      M.marcarLido(cap.id, i);
      atualizarTopo();
      andarFila();
    }
  }, { root: raiz.querySelector('.mg-paginas'), rootMargin: '-45% 0px -45% 0px' });
  raiz.querySelectorAll('.mg-pag').forEach((p) => obs.observe(p));
  l.obs = obs;

  raiz.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mg]');
    const refazer = e.target.closest('[data-refazer]');
    if (refazer) { l.estado[Number(refazer.dataset.refazer)] = ''; processar(Number(refazer.dataset.refazer), true).then(andarFila); return; }
    const seg = e.target.closest('.segmentado [data-v]');
    if (seg) {
      const campo = seg.closest('.segmentado').dataset.campo;
      if (cfg[campo] === seg.dataset.v) return;
      cfg[campo] = seg.dataset.v;
      salvarCfg();
      seg.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('sel', x === seg));
      // outro idioma ou jeito: retraduz (o que já estava salvo do outro jeito continua guardado)
      l.estado = [];
      l.dados = [];
      raiz.querySelectorAll('.mg-camada').forEach((c) => { c.innerHTML = ''; });
      andarFila();
      return;
    }
    if (!b) {
      // toque na página: mostra/esconde a barra
      if (e.target.closest('.mg-pag')) { raiz.classList.toggle('sem-barra'); raiz.querySelector('.mg-menu').hidden = true; }
      return;
    }
    const acao = b.dataset.mg;
    if (acao === 'fechar') fecharLeitor();
    if (acao === 'alternar') { l.mostrarOriginal = !l.mostrarOriginal; atualizarTopo(); }
    if (acao === 'menu') { const m = raiz.querySelector('.mg-menu'); m.hidden = !m.hidden; }
    if (acao === 'refazer') { raiz.querySelector('.mg-menu').hidden = true; l.estado[l.atual] = ''; processar(l.atual, true).then(andarFila); }
  });
  // segurar a página mostra o original enquanto o dedo estiver nela
  let segurar = 0;
  raiz.addEventListener('pointerdown', (e) => { if (e.target.closest('.mg-pag')) segurar = setTimeout(() => raiz.classList.add('espiar'), 380); });
  const soltar = () => { clearTimeout(segurar); raiz.classList.remove('espiar'); };
  raiz.addEventListener('pointerup', soltar);
  raiz.addEventListener('pointercancel', soltar);
  raiz.querySelector('.mg-paginas').addEventListener('scroll', soltar, { passive: true });

  atualizarTopo();
  requestAnimationFrame(() => {
    const alvo = raiz.querySelector(`.mg-pag[data-i="${l.atual}"]`);
    if (alvo && l.atual) alvo.scrollIntoView({ block: 'start' });
    andarFila();
  });
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: { manga: true } }));
}

export function leitorAberto() {
  return !!leitor;
}

export function fecharLeitor() {
  if (!leitor) return;
  leitor.obs?.disconnect();
  leitor.raiz.remove();
  leitor = null;
  window.dispatchEvent(new CustomEvent('augpt-folha', { detail: null }));
}

// teste no navegador
if (!nativo) window.__lerCapitulo = lerCapitulo;
