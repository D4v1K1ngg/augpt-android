/** Plugin AuGPTSistema (AuGPTSistema.kt): área de transferência, compartilhar, segundo plano e notificações. */
import { registerPlugin, Capacitor } from '@capacitor/core';

export const Sistema = registerPlugin('AuGPTSistema');
export const nativo = Capacitor.isNativePlatform();

/** Um arquivo do cache do app (caminho absoluto) como File, para passar pelos anexos. */
export async function arquivoComoFile(caminho, nome, mime) {
  const r = await fetch(Capacitor.convertFileSrc(caminho.startsWith('file://') ? caminho : `file://${caminho}`));
  const b = await r.blob();
  return new File([b], nome || caminho.split('/').pop(), { type: mime || b.type });
}
