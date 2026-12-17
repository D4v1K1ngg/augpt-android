/**
 * Seletor de modelo do chat: os modelos baixados, com motor (GPU/CPU), velocidade medida neste celular e
 * se cabem na RAM. Tocar troca na hora; "Baixar mais modelos" abre a página de Modelos dos Ajustes.
 */
import { cfg, todosModelos, ICONES, ouvir as ouvirEvento } from '../estado.js';
import { esc } from '../md.js';
import * as motor from '../motor.js';
import * as dl from '../downloads.js';
import { aparelho, avaliar, ROTULO_NIVEL } from '../aparelho.js';
import { abrirFolha, empurrar, fecharFolha, paginaAtual, redesenharFolha } from './folha.js';
import { paginaModelos } from './ajustes.js';

let trocar = null;
export const configurarSeletor = (fn) => { trocar = fn; };

let desligar = null;

const paginaSeletor = {
  titulo: 'Modelo',
  aoSair() { desligar?.(); desligar = null; },
  async desenhar(el) {
    const a = await aparelho();
    const lista = todosModelos();
    const tamanhos = await Promise.all(lista.map((m) => motor.baixado(m)));
    const baixados = lista.filter((_, i) => tamanhos[i] > 0);
    const emAndamento = lista.filter((m) => dl.baixando(m.id));
    const carregado = motor.modeloCarregado();

    const item = (m) => {
      const av = avaliar(m, a);
      const v = cfg.velocidades[m.id]?.media;
      const atual = cfg.modelo === m.id;
      const estadoMotor = carregado === m.id ? `carregado · ${(motor.backendCarregado() || '').toUpperCase()}` : '';
      return `<button class="item-modelo ${atual ? 'atual' : ''}" data-id="${m.id}" type="button">
        <span class="radio">${atual ? '●' : ''}</span>
        <span class="txt"><b>${esc(m.nome)}${m.visao ? ' <span class="selo visao">vê imagens</span>' : ''}</b>
          <small>${m.motor === 'litert' ? 'GPU (LiteRT-LM)' : 'CPU (llama.cpp)'}${v ? ` · ${v.toFixed(1)} tok/s` : ''}${estadoMotor ? ` · ${estadoMotor}` : ''}</small>
          ${['pesado', 'nao-cabe', 'incompativel'].includes(av.nivel) ? `<small class="alerta">${ROTULO_NIVEL[av.nivel]}: ${esc(av.texto)}</small>` : ''}
        </span></button>`;
    };

    el.innerHTML = `
      ${baixados.length ? `<div class="lista-modelos">${baixados.map(item).join('')}</div>` : '<p class="sx-nota">Nenhum modelo baixado ainda.</p>'}
      ${emAndamento.length ? `<h3>Baixando</h3>${emAndamento.map((m) => `<p class="progresso-txt" data-dl="${m.id}">${esc(m.nome)} · ${esc(dl.textoProgresso(m.id) || 'Começando…')}</p>`).join('')}` : ''}
      <p class="sx-nota">Só os modelos marcados com “vê imagens” entendem fotos e prints. Arquivos (PDF, Word, texto) funcionam com todos.</p>
      <button class="botao pequeno secundario largo" id="maisModelos" type="button">${ICONES.baixar} Baixar ou gerenciar modelos</button>`;

    el.querySelectorAll('.item-modelo').forEach((b) => {
      b.onclick = async () => {
        fecharFolha();
        if (b.dataset.id !== cfg.modelo) await trocar?.(b.dataset.id);
      };
    });
    el.querySelector('#maisModelos').onclick = () => empurrar(paginaModelos);

    desligar?.();
    const offDl = ouvirEvento('downloads', () => {
      if (paginaAtual() !== paginaSeletor) return;
      el.querySelectorAll('[data-dl]').forEach((p) => {
        const m = lista.find((x) => x.id === p.dataset.dl);
        p.textContent = `${m.nome} · ${dl.textoProgresso(m.id) || 'Começando…'}`;
      });
    });
    const offBaixou = ouvirEvento('baixou', () => { if (paginaAtual() === paginaSeletor) redesenharFolha(); });
    desligar = () => { offDl(); offBaixou(); };
  },
};

export const abrirSeletor = () => abrirFolha(paginaSeletor);
