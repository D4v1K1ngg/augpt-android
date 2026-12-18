/**
 * Galeria por sentido: indexa as fotos do celular com o MobileCLIP (no aparelho) e acha pelo que tem nelas
 * ("controle do ar-condicionado", "recibo do mercado", "cachorro na praia").
 */
import { Capacitor } from '@capacitor/core';
import { $, aviso, ICONES } from '../estado.js';
import { esc } from '../md.js';
import * as visao from '../visao.js';
import * as ferramentas from '../ferramentas.js';
import { abrirFolha, redesenharFolha, folhaAberta, paginaAtual } from './folha.js';

const F = ferramentas.Ferramentas;
let progresso = null;
let ouvinte = null;
let ultimaBusca = '';
let anexarFn = null;

async function ouvirProgresso() {
  if (ouvinte || !ferramentas.nativo) return;
  ouvinte = await F.addListener('galeriaProgresso', (p) => {
    progresso = p.fim ? null : p;
    if (p.erro) aviso(`Galeria: ${p.erro}`, 5000);
    if (p.fim && !p.erro) aviso(`Galeria pronta: ${p.feitas} fotos`, 3000);
    if (folhaAberta() && paginaAtual() === pagina) {
      const t = $('galProgresso');
      if (t && !p.fim) t.textContent = `Lendo as fotos: ${p.feitas} de ${p.total}`;
      else redesenharFolha();
    }
  });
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

/** Busca e desenha a grade de resultados dentro de `el` (usado na tela e no cartão do chat). */
export async function resultadosGaleria(el, busca, { anexar } = {}) {
  if (anexar) anexarFn = anexar;
  el.innerHTML = '<p class="ajuda">Procurando…</p>';
  if (!ferramentas.nativo) { el.innerHTML = '<p class="ajuda">A galeria só funciona no app instalado.</p>'; return; }
  const st = await F.galeriaEstado().catch(() => ({}));
  if (!(await visao.instalado())) {
    el.innerHTML = '<p class="acao-aviso">A busca na galeria usa o MobileCLIP. Baixe em Ajustes → Imagens.</p>';
    return;
  }
  if (!st.permitido || !st.indexadas) {
    el.innerHTML = `<p class="acao-aviso">${st.permitido ? 'As fotos ainda não foram lidas.' : 'Preciso de permissão para ver as fotos.'}</p><div class="botoes"><button class="botao pequeno" type="button">Configurar a galeria</button></div>`;
    el.querySelector('button').onclick = () => abrirGaleria();
    return;
  }
  try {
    const ids = await visao.idsTexto(await consultaEmIngles(busca));
    const r = await F.galeriaBuscar({ ids, k: 24 });
    const fotos = Array.from(r.fotos || []);
    const melhor = fotos[0]?.nota || 0;
    // só as que estão perto da melhor (o CLIP dá notas baixas e próximas)
    const boas = fotos.filter((f, i) => i < 4 || f.nota >= melhor - 0.04).slice(0, 12);
    if (!boas.length) { el.innerHTML = '<p class="ajuda">Nada parecido.</p>'; return; }
    el.innerHTML = `<div class="grade-fotos">${boas.map((f) => `<button class="foto-gal" data-id="${f.id}" type="button"><img src="${esc(Capacitor.convertFileSrc(f.miniatura))}" alt="" loading="lazy"><small>${new Date(f.data).toLocaleDateString('pt-BR')}</small></button>`).join('')}</div>
      <p class="ajuda">Toque para abrir · segure para anexar no chat</p>`;
    el.querySelectorAll('.foto-gal').forEach((b) => {
      const foto = boas.find((x) => String(x.id) === b.dataset.id);
      let segurou = false;
      let t;
      b.addEventListener('touchstart', () => { segurou = false; t = setTimeout(() => { segurou = true; anexarFn?.(foto); }, 550); }, { passive: true });
      b.addEventListener('touchend', () => clearTimeout(t));
      b.addEventListener('touchmove', () => clearTimeout(t), { passive: true });
      b.onclick = () => { if (!segurou) F.galeriaAbrir({ id: foto.id }).catch((e) => aviso(e.message)); };
    });
  } catch (e) {
    el.innerHTML = `<p class="acao-aviso">Não deu para buscar: ${esc(e.message)}</p>`;
  }
}

const pagina = {
  titulo: 'Galeria',
  async desenhar(el) {
    await ouvirProgresso();
    const clipOk = await visao.instalado();
    const st = ferramentas.nativo ? await F.galeriaEstado().catch(() => ({})) : { permitido: false, indexadas: 0 };
    el.innerHTML = `
      <p class="ajuda">Ache fotos descrevendo o que tem nelas: “controle do ar-condicionado”, “recibo do mercado”, “cachorro na praia”. As fotos são lidas no celular pelo MobileCLIP; nada sai do aparelho.</p>
      ${!clipOk ? '<div class="cartao-modelo"><p>Primeiro baixe o <b>MobileCLIP</b> em Ajustes → Imagens.</p></div>' : !st.permitido ? `<div class="cartao-modelo"><p>O AuGPT precisa ver as suas fotos para ler cada uma.</p><button class="botao pequeno" id="galPermitir" type="button">Permitir acesso às fotos</button></div>` : `
      <div class="cartao-modelo"><div class="cab"><strong>${st.indexadas} fotos lidas</strong>${progresso || st.trabalhando ? '<span class="selo">lendo…</span>' : ''}</div>
        <p id="galProgresso">${progresso ? `Lendo as fotos: ${progresso.feitas} de ${progresso.total}` : st.indexadas ? 'Toque em Atualizar depois de tirar fotos novas.' : 'Leva alguns minutos na primeira vez (as mais novas primeiro). Dá para usar o app enquanto isso.'}</p>
        <div class="botoes">${progresso || st.trabalhando ? '<button class="botao pequeno secundario" id="galParar" type="button">Pausar</button>' : `<button class="botao pequeno" id="galIndexar" type="button">${st.indexadas ? 'Atualizar' : 'Ler as fotos'}</button>`}
        ${st.indexadas ? '<button class="botao pequeno perigo" id="galApagar" type="button">Apagar índice</button>' : ''}</div></div>
      ${st.indexadas ? `<input id="galBusca" class="caixa-texto" type="search" placeholder="O que tem na foto?" value="${esc(ultimaBusca)}"><div id="galResultados"></div>` : ''}`}`;
    $('galPermitir')?.addEventListener('click', async () => { await F.galeriaPermissao().catch(() => {}); redesenharFolha(); });
    $('galIndexar')?.addEventListener('click', async () => { try { await F.galeriaIndexar(); progresso = { feitas: st.indexadas, total: '…' }; redesenharFolha(); } catch (e) { aviso(e.message); } });
    $('galParar')?.addEventListener('click', async () => { await F.galeriaParar(); progresso = null; setTimeout(redesenharFolha, 600); });
    $('galApagar')?.addEventListener('click', async () => { if (confirm('Apagar o índice das fotos? (as fotos não são apagadas)')) { await F.galeriaApagar(); redesenharFolha(); } });
    const busca = $('galBusca');
    if (busca) {
      let espera;
      const fazer = () => { ultimaBusca = busca.value.trim(); if (ultimaBusca) resultadosGaleria($('galResultados'), ultimaBusca); };
      busca.onkeydown = (e) => { if (e.key === 'Enter') { clearTimeout(espera); fazer(); busca.blur(); } };
      busca.oninput = () => { clearTimeout(espera); espera = setTimeout(fazer, 900); };
      if (ultimaBusca) fazer();
    }
  },
};

export function abrirGaleria() {
  abrirFolha(pagina);
}
