/**
 * Primeiros passos: aparece uma vez, na primeira abertura. Três cartões — o modelo (obrigatório),
 * a voz natural e a pesquisa melhorada (opcionais) — com o download de cada um ali mesmo.
 */
import { $, cfg, salvarCfg, todosModelos, acharModelo, aviso, ICONES, ouvir as ouvirEvento } from '../estado.js';
import { esc } from '../md.js';
import * as motor from '../motor.js';
import * as dl from '../downloads.js';
import * as supertonic from '../supertonic.js';
import * as embeddings from '../embeddings.js';
import { aparelho, avaliar, recomendar } from '../aparelho.js';
import { abrirFolha, fecharFolha, redesenharFolha, paginaAtual } from './folha.js';

let desligar = [];

const pct = (p) => `${Math.round((p || 0) * 100)}%`;

function barra(p, texto) {
  return `<div class="dl"><div class="barra"><i style="width:${pct(p)}"></i></div><span class="progresso-txt">${esc(texto)}</span></div>`;
}

const paginaPrimeiros = {
  titulo: 'Primeiros passos',
  aoSair() {
    desligar.forEach((f) => f());
    desligar = [];
    if (!cfg.introVista) { cfg.introVista = true; salvarCfg(); }
  },
  async desenhar(el) {
    const a = await aparelho();
    const rec = acharModelo(cfg.modelo) || recomendar(todosModelos(), a);
    const temModelo = rec && (await motor.baixado(rec)) > 0;
    const pm = rec && dl.baixando(rec.id) ? dl.progresso(rec.id) : null;
    const temVoz = await supertonic.instalada();
    const pv = supertonic.progressoInstalacao();
    const temEmb = await embeddings.instalado();
    const pe = embeddings.progressoInstalacao();

    const passo = (n, titulo, texto, acao, feito) => `
      <div class="passo-intro ${feito ? 'feito' : ''}">
        <span class="num">${feito ? '✓' : n}</span>
        <div><b>${titulo}</b><p>${texto}</p>${acao}</div>
      </div>`;

    const acaoModelo = temModelo
      ? '<span class="selo">pronto</span>'
      : pm
        ? barra(pm.p, pm.estado === 'pausado' ? 'Pausado (esperando Wi-Fi?)' : `Baixando ${rec.nome}… ${pct(pm.p)}`)
        : rec ? `<button class="botao pequeno" id="ppModelo" type="button">${ICONES.baixar} Baixar ${esc(rec.nome)} · ${rec.gb} GB</button>` : '';
    const acaoVoz = temVoz
      ? '<span class="selo">instalada</span>'
      : pv ? barra(pv.total ? pv.bytes / pv.total : 0, pv.texto) : `<button class="botao pequeno secundario" id="ppVoz" type="button">${ICONES.baixar} Baixar · ${supertonic.TAMANHO_MB} MB</button>`;
    const acaoEmb = temEmb
      ? '<span class="selo">instalada</span>'
      : pe ? barra(pe.total ? pe.bytes / pe.total : 0, pe.texto) : `<button class="botao pequeno secundario" id="ppEmb" type="button">${ICONES.baixar} Baixar · ${embeddings.TAMANHO_MB} MB</button>`;

    el.innerHTML = `
      <div class="intro">
        <div class="orbe"><i></i></div>
        <p>O AuGPT roda a IA direto no seu ${esc(a.modelo || 'celular')}: as conversas não saem do aparelho e só a pesquisa usa a internet. Três downloads, feitos uma vez só (de preferência no Wi-Fi):</p>
      </div>
      ${passo(1, 'O cérebro: modelo de IA', rec ? `${esc(rec.nome)} — ${esc(avaliar(rec, a).texto)}. Dá pra trocar depois em Ajustes → Modelos.` : 'Escolha um modelo em Ajustes → Modelos.', acaoModelo, temModelo)}
      ${passo(2, 'Voz natural (opcional)', 'Lê as respostas com uma voz bem mais natural que a do Android. Sem ela, o app usa a voz do sistema.', acaoVoz, temVoz)}
      ${passo(3, 'Pesquisa melhorada (opcional)', 'Escolhe os trechos das páginas pelo sentido da pergunta. Respostas de pesquisa mais certeiras.', acaoEmb, temEmb)}
      <p class="sx-nota">Dica: o botão acima da caixa de texto escolhe o jeito de responder — Rápido, Pesquisa, Profundo ou Só conversa. Para perguntar falando, toque no microfone.</p>
      <button class="botao" id="ppPronto" type="button">${temModelo ? 'Começar' : 'Continuar (os downloads seguem em segundo plano)'}</button>`;

    $('ppModelo')?.addEventListener('click', async () => {
      cfg.modelo = rec.id;
      salvarCfg();
      try { await dl.iniciar(rec); } catch (e) { aviso(e.message, 5000); }
      redesenharFolha();
    });
    $('ppVoz')?.addEventListener('click', () => {
      cfg.motorVoz = 'supertonic';
      salvarCfg();
      supertonic.instalar().catch((e) => aviso(e.message, 5000)).finally(() => paginaAtual() === paginaPrimeiros && redesenharFolha());
      redesenharFolha();
    });
    $('ppEmb')?.addEventListener('click', () => {
      embeddings.instalar()
        .then(() => { embeddings.esquecerDisponibilidade(); return embeddings.preCarregar(); })
        .catch((e) => aviso(e.message, 5000))
        .finally(() => paginaAtual() === paginaPrimeiros && redesenharFolha());
      redesenharFolha();
    });
    $('ppPronto').onclick = () => { cfg.introVista = true; salvarCfg(); fecharFolha(); };

    // progresso ao vivo
    desligar.forEach((f) => f());
    let quadro = 0;
    const redesenhar = () => {
      if (quadro || paginaAtual() !== paginaPrimeiros) return;
      quadro = setTimeout(() => { quadro = 0; if (paginaAtual() === paginaPrimeiros) redesenharFolha(); }, 700);
    };
    desligar = ['downloads', 'voz', 'embeddings', 'baixou'].map((ev) => ouvirEvento(ev, redesenhar));
  },
};

export const abrirPrimeirosPassos = () => abrirFolha(paginaPrimeiros);
