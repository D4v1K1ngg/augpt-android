/**
 * YouTube: o AuGPT "assiste" a vídeos lendo a legenda (com horários), a descrição e os comentários mais
 * curtidos (NewPipe Extractor, no nativo). Sem legenda, baixa só o áudio e o Gemma 4 ouve.
 */
import { Ferramentas, nativo } from './ferramentas.js';
import { Nativo } from './nativo.js';
import { cfg } from './estado.js';

export const ehYoutube = (url) => /(^|\/\/)(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(String(url || ''));

const hms = (s) => {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
};
const mil = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} mi` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n));

/** Pedidos em que vídeo ajuda: review, teste, tutorial, "como fazer", ou quando a pessoa fala em vídeo. */
export function valeVideo(pergunta, tipo) {
  const t = String(pergunta).toLowerCase();
  if (/\b(youtube|v[ií]deo|v[ií]deos|youtuber|canal)\b/.test(t)) return true;
  if (tipo === 'produto') return true;
  return /\b(review|an[aá]lise|teste|unboxing|tutorial|passo a passo|como (fazer|montar|instalar|trocar|consertar|arrumar|configurar|usar|limpar)|vale a pena|gameplay|build|setup)\b/.test(t);
}

/**
 * Assiste a um vídeo e devolve { nome, texto, url, fonte, semFala }.
 * opcoes: { ouvir (baixar o áudio se não houver legenda), transcrever(pedacos), ui, comentarios }
 */
export async function assistir(url, { ouvir = true, transcrever, ui, comentarios = 15 } = {}) {
  if (!nativo) throw new Error('O YouTube funciona no app instalado.');
  const v = await Ferramentas.ytVideo({ url, comentarios });
  let fala = v.legenda || '';
  let origem = fala ? `legenda ${v.legendaAutomatica ? 'automática' : 'do canal'}${v.idiomaLegenda ? ` (${v.idiomaLegenda})` : ''}` : '';

  // sem legenda: o Gemma ouve o áudio (vídeos de até 20 min)
  if (!fala && ouvir && v.temAudio && v.duracao > 0 && v.duracao <= 20 * 60 && cfg.ouvirAudio !== false && transcrever) {
    try {
      ui?.etapa('youtube', { texto: `Sem legenda: baixando o áudio de “${v.titulo.slice(0, 40)}”` });
      const a = await Ferramentas.ytAudio({ audioUrl: v.audioUrl, ext: v.audioExt });
      const r = await Nativo.audioPreparar({ caminho: a.caminho, pasta: `anexos/yt-${v.id}`, segundos: 30 });
      const pedacos = Array.from(r.pedacos || []);
      let feitos = 0;
      const partes = [];
      for (const p of pedacos) {
        ui?.etapa('transcrever', { i: ++feitos, n: pedacos.length });
        const t = await transcrever([p]);
        partes.push(`[${hms((feitos - 1) * 30)}] ${t}`);
      }
      fala = partes.join('\n');
      origem = 'áudio transcrito pelo Gemma 4';
    } catch (e) {
      console.warn('[youtube] não deu para ouvir o áudio', e);
    }
  }

  const caps = Array.from(v.capitulos || []);
  const coms = Array.from(v.comentarios || []);
  const texto = [
    `Vídeo do YouTube: ${v.titulo}`,
    `Canal: ${v.canal} · duração ${hms(v.duracao)}${v.visualizacoes > 0 ? ` · ${mil(v.visualizacoes)} visualizações` : ''}${v.data ? ` · publicado ${v.data}` : ''}`,
    `Link: ${v.url}`,
    caps.length ? `Capítulos: ${caps.map((c) => `${hms(c.inicio)} ${c.titulo}`).join('; ')}` : '',
    v.descricao ? `Descrição:\n${v.descricao.slice(0, 1500)}` : '',
    fala ? `O que é falado no vídeo (${origem}), com o horário [min:seg]:\n${fala}` : 'O vídeo não tem legenda nem transcrição: só a descrição e os comentários.',
    coms.length ? `Comentários mais curtidos:\n${coms.map((c) => `- (${c.curtidas > 0 ? `${mil(c.curtidas)} curtidas` : 'comentário'}) ${c.texto}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  return {
    nome: `▶ ${v.titulo}`,
    texto,
    url: v.url,
    semFala: !fala,
    fonte: { url: v.url, titulo: `▶ ${v.titulo}`, site: `YouTube · ${v.canal}`, miniatura: v.miniatura, video: true },
  };
}

export async function buscar(consulta, k = 4) {
  if (!nativo) return [];
  const r = await Ferramentas.ytBuscar({ consulta, k });
  return Array.from(r.videos || []);
}

/** "[4:32]" na resposta vira link que abre o vídeo naquele ponto. */
export function linkarHorarios(texto, url) {
  if (!url) return texto;
  return String(texto).replace(/\[(?:(\d+):)?(\d{1,2}):(\d{2})\](?!\()/g, (m, h, mi, s) => {
    const seg = Number(h || 0) * 3600 + Number(mi) * 60 + Number(s);
    return `[${m.slice(1, -1)}](${url}&t=${seg}s)`;
  });
}
