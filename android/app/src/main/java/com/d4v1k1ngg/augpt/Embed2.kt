package com.d4v1k1ngg.augpt

import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import com.google.mediapipe.tasks.components.containers.AudioData
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.retrieval.universalembedder.UniversalEmbedder
import com.google.mediapipe.tasks.retrieval.universalembedder.UniversalEmbedderOptions
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * EmbeddingGemma 2 (740M, ~485 MB) pelo MediaPipe UniversalEmbedder: texto, fotos, vídeo e áudio no mesmo
 * espaço de 768 números. Um texto ("final da partida") vira um vetor que dá para comparar direto com o
 * vetor de uma foto ou de um trecho de vídeo. Roda na GPU (cai para o processador se a GPU falhar).
 */
object Embed2 {
    const val ARQUIVO = "embeddinggemma-2-740m.litertlm"
    const val URL = "https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/main/$ARQUIVO"
    const val PASTA = "pesquisa/embeddinggemma2"
    const val DIM = 768

    // um só jeito de carregar para tudo (fotos, vídeo e texto): o programa da GPU fica em cache
    private const val MAX_TOKENS = 1024
    private const val TOKENS_POR_IMAGEM = 70

    private var emb: UniversalEmbedder? = null
    @Volatile var noProcessador = false
        private set
    private val trava = Any()

    fun arquivo(ctx: Context) = File(ctx.getExternalFilesDir(null), "$PASTA/$ARQUIVO")
    fun instalado(ctx: Context) = arquivo(ctx).let { it.exists() && it.length() > 100_000_000 }
    val carregado get() = emb != null

    private fun opcoes(ctx: Context, delegado: Delegate): UniversalEmbedderOptions {
        val base = BaseOptions.builder().setModelAssetPath(arquivo(ctx).absolutePath).setDelegate(delegado).build()
        return UniversalEmbedderOptions.builder()
            .setBaseOptions(base)
            .setL2Normalize(true)
            .setMaxInputLength(MAX_TOKENS)
            .setVisionTokensPerImage(TOKENS_POR_IMAGEM)
            .apply {
                if (delegado == Delegate.CPU) { setTextDelegate(Delegate.CPU); setVisionDelegate(Delegate.CPU) }
                setAudioDelegate(Delegate.CPU) // o áudio vai melhor no processador
            }
            .build()
    }

    /** Pasta de cache só nossa (o programa compilado da GPU fica aqui e a 2ª abertura é rápida). */
    private fun contexto(ctx: Context) = object : ContextWrapper(ctx.applicationContext) {
        override fun getCacheDir(): File = File(super.getCacheDir(), "eg2_v${TOKENS_POR_IMAGEM}_t$MAX_TOKENS").apply { mkdirs() }
    }

    private fun pronto(ctx: Context): UniversalEmbedder = synchronized(trava) {
        emb?.let { return it }
        if (!instalado(ctx)) throw IllegalStateException("Baixe o EmbeddingGemma 2 primeiro.")
        val c = contexto(ctx)
        val e = try {
            noProcessador = false
            UniversalEmbedder.createFromOptions(c, opcoes(ctx, Delegate.GPU))
        } catch (t: Throwable) {
            noProcessador = true
            UniversalEmbedder.createFromOptions(c, opcoes(ctx, Delegate.CPU))
        }
        emb = e
        e
    }

    fun liberar() = synchronized(trava) {
        try { emb?.close() } catch (_: Throwable) {}
        emb = null
    }

    private inline fun <T> comRecuperacao(ctx: Context, f: (UniversalEmbedder) -> T): T = synchronized(trava) {
        val e = pronto(ctx)
        try {
            f(e)
        } catch (t: Throwable) {
            if (noProcessador) throw t
            // a GPU falhou no meio: tenta de novo no processador
            liberar()
            noProcessador = true
            val cpu = UniversalEmbedder.createFromOptions(contexto(ctx), opcoes(ctx, Delegate.CPU))
            emb = cpu
            f(cpu)
        }
    }

    fun texto(ctx: Context, t: String): FloatArray = comRecuperacao(ctx) { e ->
        e.embedText(t).embeddings().first().floatEmbedding()
    }

    fun jpeg(b: Bitmap, qualidade: Int = 85): ByteArray = ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.JPEG, qualidade, it) }.toByteArray()

    fun imagem(ctx: Context, b: Bitmap): FloatArray = conteudo(ctx, listOf(jpeg(b)))

    /** Partes em ordem: String (texto), ByteArray (imagem JPEG), ShortArray (áudio 16 kHz mono). */
    fun conteudo(ctx: Context, partes: List<Any>): FloatArray = comRecuperacao(ctx) { e ->
        val itens = partes.map { p ->
            when (p) {
                is ShortArray -> {
                    val fmt = AudioData.AudioDataFormat.builder().setNumOfChannels(1).setSampleRate(16000f).build()
                    AudioData.create(fmt, p.size).apply { load(p) }
                }
                else -> p
            }
        }
        e.embedContent(itens).embeddings().first().floatEmbedding()
    }
}
