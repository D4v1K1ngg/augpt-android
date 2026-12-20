package com.d4v1k1ngg.augpt

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONArray
import org.json.JSONObject

/**
 * Ditado do modo voz (substitui o plugin de reconhecimento, que cortava palavras):
 *  - pede ao Google para esperar mais silêncio antes de encerrar (silencioMs);
 *  - se a pessoa faz uma pausa e o Google encerra, volta a ouvir na hora e emenda o que vier em seguida
 *    (até "continuarMs" sem fala nova);
 *  - avisa quando o microfone está pronto de verdade (o "bip" de ouvindo só toca aí);
 *  - devolve um diagnóstico (tempos, parciais, erros) para o registro de Execuções.
 * Tudo no thread principal (exigência do SpeechRecognizer).
 */
class Ditado(private val ctx: Context, private val emitir: (String, JSONObject) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var rec: SpeechRecognizer? = null
    private var ativo = false
    private var juntado = ""        // texto já fechado em trechos anteriores
    private var parcial = ""        // trecho atual
    private var t0 = 0L
    private var silencioMs = 1800
    private var continuarMs = 1400
    private var maxMs = 30000
    private var falouAlgo = false
    private var emContinuacao = false
    private var tentativasOcupado = 0
    private val diag = JSONArray()
    private var fimContinuar: Runnable? = null
    private var fimMax: Runnable? = null
    private var esperaMs = 7000          // sem ninguém falar: reabre quieto até este tempo
    private var reaberturas = 0
    private var jaAvisouPronto = false
    private var alvoAtual: ComponentName? = null

    private fun marca(evento: String, extra: Any? = null) {
        diag.put(JSONObject().put("ms", SystemClock.elapsedRealtime() - t0).put("e", evento).apply { if (extra != null) put("d", extra) })
    }

    private fun motor(): ComponentName? {
        // se o AuGPT é o assistente padrão, o reconhecedor padrão é o nosso repasse: vai direto a um de verdade.
        // O do app Google (online) respeita o tempo de silêncio; o do "Android System Intelligence" (no aparelho)
        // encerra cedo, então fica por último.
        val lista = ctx.packageManager.queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), 0)
            .map { ComponentName(it.serviceInfo.packageName, it.serviceInfo.name) }
            .filter { it.packageName != ctx.packageName }
        marca("reconhecedores", JSONArray(lista.map { it.flattenToShortString() }))
        val pref = preferido
        return lista.firstOrNull { pref != null && it.packageName == pref }
            ?: lista.firstOrNull { it.packageName == "com.google.android.googlequicksearchbox" }
            ?: lista.firstOrNull { it.packageName.startsWith("com.google") && it.packageName != "com.google.android.as" }
            ?: lista.firstOrNull { it.packageName != "com.google.android.as" }
            ?: lista.firstOrNull()
    }

    /** Pacote escolhido em Ajustes (null = automático). */
    var preferido: String? = null

    fun iniciar(silencio: Int, continuar: Int, maximo: Int, espera: Int = 7000) = main.post {
        pararAgora("novo")
        ativo = true
        juntado = ""; parcial = ""; falouAlgo = false; emContinuacao = false; tentativasOcupado = 0; reaberturas = 0; jaAvisouPronto = false; alvoAtual = null
        silencioMs = silencio; continuarMs = continuar; maxMs = maximo; esperaMs = espera
        while (diag.length() > 0) diag.remove(0)
        t0 = SystemClock.elapsedRealtime()
        marca("inicio", JSONObject().put("silencioMs", silencio).put("continuarMs", continuar))
        fimMax = Runnable { marca("tempoMaximo"); encerrar("tempo maximo") }.also { main.postDelayed(it, maxMs.toLong()) }
        abrir()
    }

    /** novo = cria outro reconhecedor (depois de erro); senão reaproveita (reabrir na hora, sem perder fala). */
    private fun abrir(novo: Boolean = false) {
        if (!ativo) return
        if (novo || rec == null) {
            rec?.destroy()
            if (alvoAtual == null || novo) alvoAtual = motor()
            val alvo = alvoAtual
            rec = (if (alvo != null) SpeechRecognizer.createSpeechRecognizer(ctx, alvo) else SpeechRecognizer.createSpeechRecognizer(ctx)).apply {
                setRecognitionListener(ouvinte)
            }
        }
        val alvo = alvoAtual
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, silencioMs)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, silencioMs)
            .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 1500)
        marca(if (emContinuacao) "reabrir" else "abrir", alvo?.packageName ?: "padrao")
        try { rec?.startListening(i) } catch (t: Throwable) { marca("erroAbrir", t.message); encerrar("erro ao abrir") }
    }

    private val ouvinte = object : RecognitionListener {
        override fun onReadyForSpeech(p: Bundle?) {
            marca("pronto")
            if (!emContinuacao && !jaAvisouPronto) { jaAvisouPronto = true; emitir("ditadoPronto", JSONObject()) }
        }
        override fun onBeginningOfSpeech() {
            marca("comecouFala")
            falouAlgo = true
            fimContinuar?.let { main.removeCallbacks(it) }; fimContinuar = null
        }
        override fun onRmsChanged(v: Float) {}
        override fun onBufferReceived(b: ByteArray?) {}
        override fun onEndOfSpeech() = marca("fimFala")
        override fun onPartialResults(r: Bundle?) {
            val t = r?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
            if (t.isBlank()) return
            parcial = t
            fimContinuar?.let { main.removeCallbacks(it) }; fimContinuar = null
            emitir("ditadoParcial", JSONObject().put("texto", junto()))
        }
        override fun onResults(r: Bundle?) {
            val t = r?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().ifBlank { parcial }
            marca("resultado", t)
            if (t.isNotBlank()) juntado = listOf(juntado, t).filter { it.isNotBlank() }.joinToString(" ")
            parcial = ""
            if (juntado.isBlank()) return encerrar("sem fala")
            // pausa no meio da frase? volta a ouvir e emenda; se ninguém falar em continuarMs, encerra
            emContinuacao = true
            emitir("ditadoParcial", JSONObject().put("texto", juntado))
            fimContinuar = Runnable { marca("semContinuacao"); encerrar("silencio") }.also { main.postDelayed(it, continuarMs.toLong()) }
            main.postDelayed({ abrir() }, 40)
        }
        override fun onError(e: Int) {
            marca("erro", e)
            val passou = SystemClock.elapsedRealtime() - t0
            when (e) {
                // 5 cliente, 8 ocupado, 11 desconectou (comum ao reabrir rápido demais): outro reconhecedor, de novo
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_CLIENT, 11 -> {
                    if (tentativasOcupado++ < 4) { main.postDelayed({ abrir(novo = true) }, 250); return }
                    encerrar(if (juntado.isNotBlank() || parcial.isNotBlank()) "silencio" else "ocupado")
                }
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                    // numa continuação: o tempo de espera (fimContinuar) decide; reabre para pegar o resto
                    if (emContinuacao && fimContinuar != null) { main.postDelayed({ abrir(novo = true) }, 60); return }
                    // ninguém falou ainda: reabre quieto até "esperaMs" (antes encerrava em 1,6 s e bipava de novo)
                    if (!falouAlgo && juntado.isBlank() && passou < esperaMs && reaberturas++ < 12) {
                        marca("reabrirQuieto")
                        main.postDelayed({ abrir(novo = true) }, 60)
                        return
                    }
                    encerrar(if (juntado.isNotBlank() || parcial.isNotBlank()) "silencio" else "sem fala")
                }
                else -> encerrar(if (juntado.isNotBlank() || parcial.isNotBlank()) "silencio" else "erro $e")
            }
        }
        override fun onEvent(t: Int, p: Bundle?) {}
    }

    private fun junto() = listOf(juntado, parcial).filter { it.isNotBlank() }.joinToString(" ")

    private fun encerrar(motivo: String) {
        if (!ativo) return
        ativo = false
        fimContinuar?.let { main.removeCallbacks(it) }; fimContinuar = null
        fimMax?.let { main.removeCallbacks(it) }; fimMax = null
        val texto = junto()
        marca("fim", motivo)
        try { rec?.cancel() } catch (_: Throwable) {}
        rec?.destroy(); rec = null
        emitir("ditadoFim", JSONObject().put("texto", texto).put("motivo", motivo).put("falou", falouAlgo).put("diag", JSONArray(diag.toString())))
    }

    /** Para agora e entrega o que já ouviu (motivo "parado"); "novo" descarta sem avisar. */
    fun parar(motivo: String = "parado") = main.post { pararAgora(motivo) }

    private fun pararAgora(motivo: String) {
        if (!ativo) return
        if (motivo == "novo") {
            ativo = false
            fimContinuar?.let { main.removeCallbacks(it) }; fimContinuar = null
            fimMax?.let { main.removeCallbacks(it) }; fimMax = null
            rec?.destroy(); rec = null
            return
        }
        encerrar(motivo)
    }
}
