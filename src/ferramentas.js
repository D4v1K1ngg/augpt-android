/**
 * Fase 3: controle do celular, scanner de documentos, tradutor offline e notificações (plugin AuGPTFerramentas).
 */
import { registerPlugin, Capacitor } from '@capacitor/core';

export const Ferramentas = registerPlugin('AuGPTFerramentas');
export const nativo = Capacitor.isNativePlatform();

export const IDIOMAS = [
  ['pt', 'Português'], ['en', 'Inglês'], ['es', 'Espanhol'], ['fr', 'Francês'], ['de', 'Alemão'], ['it', 'Italiano'],
  ['ja', 'Japonês'], ['zh', 'Chinês'], ['ko', 'Coreano'], ['ru', 'Russo'], ['ar', 'Árabe'], ['hi', 'Hindi'],
  ['nl', 'Holandês'], ['pl', 'Polonês'], ['tr', 'Turco'], ['uk', 'Ucraniano'], ['sv', 'Sueco'], ['he', 'Hebraico'],
  ['id', 'Indonésio'], ['vi', 'Vietnamita'], ['th', 'Tailandês'], ['el', 'Grego'], ['cs', 'Tcheco'], ['ro', 'Romeno'],
];
export const nomeIdioma = (c) => IDIOMAS.find(([k]) => k === c)?.[1] || c;
const sem = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function codigoIdioma(nome) {
  const n = sem(nome);
  const achado = IDIOMAS.find(([k, r]) => sem(r) === n || k === n || sem(r).startsWith(n.slice(0, 4)));
  if (achado) return achado[0];
  if (/ingl|english/.test(n)) return 'en';
  if (/portug/.test(n)) return 'pt';
  if (/espanh|castelh|spanish/.test(n)) return 'es';
  return n.slice(0, 2);
}

/* ------------------------------ controle ------------------------------ */

export async function controlar(params) {
  if (!nativo) return { ok: true, demo: true, nivel: 60, ligada: true };
  return Ferramentas.controlar(params);
}

export async function estado() {
  if (!nativo) return { bateria: 81, carregando: false, temperatura: 31.5, espacoLivre: 180e9, espacoTotal: 512e9, ramLivre: 5.2e9, ramTotal: 12e9, volumeMidia: 40, modoSom: 'normal', economia: false, lanterna: false };
  return Ferramentas.estado();
}

const gb = (b) => `${(b / 1e9).toFixed(b >= 100e9 ? 0 : 1).replace('.', ',')} GB`;
export function estadoComoTexto(e) {
  const min = e.cargaFaltaMs > 0 ? Math.round(e.cargaFaltaMs / 60000) : 0;
  return [
    `🔋 **Bateria:** ${e.bateria}%${e.carregando ? ` · carregando${min ? ` (cheia em ~${min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`})` : ''}` : ''}${e.economia ? ' · economia de energia ligada' : ''} · ${String(e.temperatura).replace('.', ',')} °C`,
    `💾 **Armazenamento:** ${gb(e.espacoLivre)} livres de ${gb(e.espacoTotal)}`,
    `🧠 **Memória (RAM):** ${gb(e.ramLivre)} livres de ${gb(e.ramTotal)}`,
    `🔊 **Volume de mídia:** ${e.volumeMidia}% · modo ${e.modoSom}`,
  ].join('\n');
}

export const abrirPermissao = (qual) => (nativo ? Ferramentas.abrirPermissao({ qual }) : Promise.resolve());

/* ------------------------------ tradutor ------------------------------ */

export async function traduzir(texto, para = 'pt', de = 'auto') {
  if (!nativo) return { texto: `[tradução offline para ${nomeIdioma(para)} — no celular]\n${texto}`, de: 'en', para };
  return Ferramentas.traduzir({ texto, para, de });
}

/* ------------------------------ scanner ------------------------------ */

export async function digitalizar() {
  if (!nativo) throw new Error('O scanner de documentos só funciona no app instalado.');
  return Ferramentas.digitalizar({ paginas: 20 });
}

/* ------------------------------ notificações ------------------------------ */

export async function notificacoesPermitidas() {
  if (!nativo) return true;
  return !!(await Ferramentas.notifEstado().catch(() => ({}))).permitido;
}

export async function notificacoes(horas = 24) {
  if (!nativo) {
    const t = Date.now();
    return [
      { app: 'WhatsApp', titulo: 'Djeison', texto: 'Davi, consegue passar aqui amanhã às 15h pra ver o site?', em: t - 3600e3 },
      { app: 'Nubank', titulo: 'Compra aprovada', texto: 'Compra de R$ 89,90 aprovada em MERCADO LIVRE.', em: t - 2 * 3600e3 },
      { app: 'Correios', titulo: 'Objeto saiu para entrega', texto: 'Seu objeto QB123 saiu para entrega ao destinatário.', em: t - 5 * 3600e3 },
      { app: 'Shopee', titulo: '🔥 Ofertas relâmpago', texto: 'Até 70% OFF só hoje!', em: t - 6 * 3600e3 },
    ];
  }
  const r = await Ferramentas.notifLista({ desde: Date.now() - horas * 3600e3 });
  return Array.from(r.itens || []);
}

/** Texto compacto para o modelo (mais recentes primeiro, agrupadas por app). */
export function notificacoesComoTexto(lista, maxLetras = 9000) {
  const porApp = new Map();
  for (const n of [...lista].sort((a, b) => b.em - a.em)) {
    if (!porApp.has(n.app)) porApp.set(n.app, []);
    porApp.get(n.app).push(n);
  }
  let out = '';
  for (const [app, ns] of porApp) {
    out += `\n## ${app} (${ns.length})\n`;
    for (const n of ns.slice(0, 15)) {
      const h = new Date(n.em).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      out += `- [${h}] ${n.titulo ? `${n.titulo}: ` : ''}${String(n.texto || '').replace(/\s+/g, ' ').slice(0, 300)}\n`;
    }
    if (out.length > maxLetras) break;
  }
  return out.trim().slice(0, maxLetras);
}
