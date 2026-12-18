/**
 * Tela "Atualização": versão instalada × nova, novidades, baixar (com progresso), conferir e instalar.
 */
import { $, cfg, salvarCfg, aviso, ICONES, ouvir as ouvirEvento } from '../estado.js';
import { esc } from '../md.js';
import * as atualizacao from '../atualizacao.js';
import { Celular } from '../acoes.js';
import { abrirFolha, empurrar, redesenharFolha, paginaAtual } from './folha.js';

let ultimo = null; // resultado do último verificar()
let pronto = null; // caminho do APK baixado e conferido
let erro = '';
let etapa = '';
let esperandoPermissao = false;

// voltou da tela "instalar apps desconhecidos": continua sozinho
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && esperandoPermissao && pronto) {
    esperandoPermissao = false;
    setTimeout(instalarAgora, 600);
  }
});
let desligar = null;

export const ultimaVerificacao = () => ultimo;

/** Confere em segundo plano (ao abrir o app). Devolve a info se tiver versão nova não ignorada. */
export async function verificarAoAbrir() {
  if (cfg.atualizarAuto === false) return null;
  try {
    const r = await atualizacao.verificar();
    if (r.nova) ultimo = r;
    if (r.disponivel && String(r.nova.codigo) !== String(cfg.atualizacaoIgnorada || '')) return r;
  } catch (e) {
    console.warn('[atualização]', e);
  }
  return null;
}

const pagina = {
  titulo: 'Atualização',
  aoSair() { desligar?.(); desligar = null; },
  async desenhar(el) {
    if (!desligar) {
      let quadro = 0;
      let etapa = '';
      desligar = ouvirEvento('atualizacao', () => {
        if (paginaAtual() !== pagina) return;
        // baixando: só mexe na barra e no texto (redesenhar a página inteira a cada pedaço fazia a tela piscar)
        const p = atualizacao.progresso();
        const barra = document.querySelector('#folhaConteudo .dl .barra i');
        const txt = document.querySelector('#folhaConteudo .dl .progresso-txt');
        const agora = p ? `${p.etapa || ''}|${!!p.total}` : '';
        if (p && barra && txt && agora === etapa) {
          barra.style.width = `${p.total ? (p.bytes / p.total) * 100 : 0}%`;
          txt.textContent = p.texto;
          return;
        }
        etapa = agora;
        if (quadro) return;
        quadro = setTimeout(() => { quadro = 0; if (paginaAtual() === pagina) redesenharFolha(); }, 150);
      });
    }
    const atual = await atualizacao.instalada();
    const p = atualizacao.progresso();
    const r = ultimo;
    let corpo;
    if (!r) {
      corpo = '<p class="sx-nota">Conferindo no GitHub…</p>';
    } else if (!r.disponivel) {
      corpo = `<div class="cartao-modelo em-uso"><div class="cab"><strong>Você está na versão mais nova</strong><span class="selo">em dia</span></div><p>${esc(atual.versao)}${r.nova ? ` · publicada em ${new Date(r.nova.data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}</p></div>`;
    } else {
      const n = r.nova;
      corpo = `
        <div class="cartao-modelo em-uso">
          <div class="cab"><strong>Nova versão: ${esc(n.versao)}</strong><span class="selo">${Math.round(n.tamanho / 1e6)} MB</span></div>
          <p>Você tem a ${esc(atual.versao)} (${atual.variante === 'generico' ? 'genérico' : 'otimizado'}). Publicada em ${new Date(n.data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.</p>
          ${r.novidades?.length ? `<h3>Novidades</h3><ul class="novidades">${r.novidades.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${p ? `<div class="dl"><div class="barra"><i style="width:${p.total ? (p.bytes / p.total) * 100 : 0}%"></i></div><span class="progresso-txt">${esc(p.texto)}</span></div>`
            : pronto ? `<p class="acao-estado ok">Baixada e conferida (SHA-256 ✓).</p><button class="botao" id="atuInstalar" type="button">Instalar agora</button>`
              : `<button class="botao" id="atuBaixar" type="button">${ICONES.baixar} Baixar e instalar</button>`}
          ${etapa && !erro ? `<p class="sx-nota">${esc(etapa)}</p>` : ''}
          ${erro ? `<p class="acao-aviso">${esc(erro)}</p>` : ''}
          <div class="botoes">
            ${!p && !pronto ? '<button class="botao pequeno secundario" id="atuIgnorar" type="button">Pular esta versão</button>' : ''}
            <button class="botao pequeno secundario" id="atuNavegador" type="button">Baixar pelo navegador</button>
          </div>
        </div>
        <p class="sx-nota">As conversas, os modelos e os ajustes continuam: a atualização só troca o app. O Android mostra a tela de instalação e pede a sua confirmação.</p>`;
    }
    el.innerHTML = `
      ${corpo}
      <button class="botao pequeno secundario" id="atuConferir" type="button">Procurar de novo</button>
      <div class="campo"><label>Procurar sozinho ao abrir<small>Confere no GitHub no máximo a cada 6 horas e avisa no chat</small></label><input class="chave" id="chAtuAuto" type="checkbox" ${cfg.atualizarAuto !== false ? 'checked' : ''}></div>`;
    $('chAtuAuto').onchange = (e) => { cfg.atualizarAuto = e.target.checked; salvarCfg(); };
    $('atuConferir').onclick = () => conferir();
    $('atuIgnorar')?.addEventListener('click', () => {
      cfg.atualizacaoIgnorada = String(r.nova.codigo);
      salvarCfg();
      aviso('Esta versão não será mais oferecida; a próxima sim');
      redesenharFolha();
    });
    $('atuBaixar')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      erro = '';
      etapa = 'Iniciando o download…';
      try {
        const baixa = atualizacao.baixar(r.nova);
        redesenharFolha();
        pronto = await baixa;
        etapa = 'Abrindo o instalador do Android…';
        redesenharFolha();
        await instalarAgora();
      } catch (er) {
        erro = `${er?.message || er}. Se continuar, use “Baixar pelo navegador”.`;
      }
      redesenharFolha();
    });
    // plano B: o navegador baixa o APK e o Android oferece instalar
    $('atuNavegador')?.addEventListener('click', () => {
      const url = r?.nova?.url || 'https://github.com/D4v1K1ngg/augpt-android/releases/tag/ultima';
      if (Celular) Celular.executar({ tipo: 'link', url }).catch(() => window.open(url, '_blank'));
      else window.open(url, '_blank');
    });
    $('atuInstalar')?.addEventListener('click', instalarAgora);
  },
};

async function instalarAgora() {
  if (!pronto) return;
  const r = await atualizacao.instalar(pronto).catch((e) => ({ erro: e.message || String(e) }));
  if (r.precisaPermissao) {
    esperandoPermissao = true;
    etapa = 'Libere “Permitir desta fonte” para o AuGPT e volte: a instalação continua sozinha.';
    aviso('Libere "Permitir desta fonte" e volte para o AuGPT', 7000);
  } else if (r.erro) {
    erro = `Não consegui abrir o instalador: ${r.erro}`;
  } else {
    etapa = 'Instalador aberto: confirme em “Atualizar”.';
  }
  redesenharFolha();
}

async function conferir() {
  ultimo = null;
  erro = '';
  redesenharFolha();
  try {
    ultimo = await atualizacao.verificar({ forcar: true });
  } catch (e) {
    ultimo = { disponivel: false };
    erro = `Não consegui conferir: ${e.message || e}`;
    aviso(erro, 5000);
  }
  redesenharFolha();
}

/** Abre a tela (já conferindo). `empilhar`: abre por cima da página atual (ex.: dentro de Ajustes → Sobre). */
export function abrirAtualizacao({ empilhar = false } = {}) {
  if (empilhar) empurrar(pagina); else abrirFolha(pagina);
  if (!ultimo || !ultimo.disponivel) conferir();
}
