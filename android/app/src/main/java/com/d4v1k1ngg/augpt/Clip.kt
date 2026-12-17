package com.d4v1k1ngg.augpt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.FloatBuffer
import java.nio.LongBuffer
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * MobileCLIP S2 (ONNX): põe foto e texto no mesmo espaço. Serve para conferir as hipóteses do Gemma
 * ("foto de castanha-do-pará" × "foto de batata assada") e para comparar a foto com imagens de referência da web.
 * O texto chega tokenizado pelo JavaScript; o pré-processamento da imagem segue o preprocessor_config.json do modelo.
 */
class Clip(private val pasta: File) {
    private val env = OrtEnvironment.getEnvironment()
    private var visao: OrtSession? = null
    private var texto: OrtSession? = null

    // pré-processamento (padrões do MobileCLIP; o preprocessor_config.json manda se existir)
    private var lado = 256
    private var recorte = 256
    private var normalizar = false
    private var media = floatArrayOf(0f, 0f, 0f)
    private var desvio = floatArrayOf(1f, 1f, 1f)
    private var escala = 1f / 255f

    val carregado get() = visao != null && texto != null

    fun carregar(threads: Int) {
        if (carregado) return
        val opc = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(threads)
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        }
        lerPreprocessamento()
        visao = env.createSession(File(pasta, "onnx/vision_model.onnx").path, opc)
        texto = env.createSession(File(pasta, "onnx/text_model_uint8.onnx").path, opc)
    }

    fun liberar() {
        try { visao?.close() } catch (_: Throwable) {}
        try { texto?.close() } catch (_: Throwable) {}
        visao = null
        texto = null
    }

    private fun lerPreprocessamento() {
        val f = File(pasta, "preprocessor_config.json")
        if (!f.exists()) return
        try {
            val j = JSONObject(f.readText())
            fun tamanho(chave: String): Int? = when (val v = j.opt(chave)) {
                is Number -> v.toInt()
                is JSONObject -> v.optInt("shortest_edge", v.optInt("height", 0)).takeIf { it > 0 }
                else -> null
            }
            tamanho("size")?.let { lado = it }
            recorte = tamanho("crop_size") ?: lado
            if (!j.optBoolean("do_center_crop", true)) recorte = lado
            normalizar = j.optBoolean("do_normalize", false)
            j.optJSONArray("image_mean")?.let { a -> media = FloatArray(3) { a.optDouble(it, 0.0).toFloat() } }
            j.optJSONArray("image_std")?.let { a -> desvio = FloatArray(3) { a.optDouble(it, 1.0).toFloat() } }
            if (j.has("rescale_factor")) escala = j.optDouble("rescale_factor", 1.0 / 255).toFloat()
        } catch (_: Throwable) {}
    }

    private fun normalizado(v: FloatArray): FloatArray {
        var n = 0.0
        for (x in v) n += x * x
        val inv = (1.0 / sqrt(n.coerceAtLeast(1e-12))).toFloat()
        return FloatArray(v.size) { v[it] * inv }
    }

    private fun saida(s: OrtSession, r: OrtSession.Result): FloatArray {
        val nome = s.outputNames.firstOrNull { it.contains("embed") } ?: s.outputNames.first()
        val t = r.get(nome).get() as OnnxTensor
        val fb = t.floatBuffer
        return FloatArray(fb.remaining()) { fb.get(it) }
    }

    /** Redimensiona pelo lado menor, recorta o centro e monta o tensor NCHW. */
    private fun tensorDe(b: Bitmap): FloatArray {
        val k = lado.toFloat() / minOf(b.width, b.height)
        val w = max(recorte, (b.width * k).roundToInt())
        val h = max(recorte, (b.height * k).roundToInt())
        val r = Bitmap.createScaledBitmap(b, w, h, true)
        val x0 = (w - recorte) / 2
        val y0 = (h - recorte) / 2
        val px = IntArray(recorte * recorte)
        r.getPixels(px, 0, recorte, x0, y0, recorte, recorte)
        if (r != b) r.recycle()
        val plano = recorte * recorte
        val out = FloatArray(3 * plano)
        for (i in 0 until plano) {
            val c = px[i]
            val rgb = floatArrayOf(((c shr 16) and 0xff).toFloat(), ((c shr 8) and 0xff).toFloat(), (c and 0xff).toFloat())
            for (ch in 0..2) {
                var v = rgb[ch] * escala
                if (normalizar) v = (v - media[ch]) / desvio[ch]
                out[ch * plano + i] = v
            }
        }
        return out
    }

    fun vetorImagem(b: Bitmap): FloatArray {
        val s = visao ?: error("CLIP não carregado")
        val dados = tensorDe(b)
        OnnxTensor.createTensor(env, FloatBuffer.wrap(dados), longArrayOf(1, 3, recorte.toLong(), recorte.toLong())).use { t ->
            s.run(mapOf(s.inputNames.first() to t)).use { r -> return normalizado(saida(s, r)) }
        }
    }

    /** ids já com início/fim; completa até 77 com o token de fim (o modelo usa o 1º fim como resumo). */
    fun vetorTexto(ids: LongArray): FloatArray {
        val s = texto ?: error("CLIP não carregado")
        val comp = 77
        val fim = 49407L
        val a = LongArray(comp) { if (it < ids.size) ids[it] else fim }
        if (ids.size > comp) a[comp - 1] = fim
        val forma = longArrayOf(1, comp.toLong())
        OnnxTensor.createTensor(env, LongBuffer.wrap(a), forma).use { tIds ->
            val mascara = LongArray(comp) { if (it < minOf(ids.size, comp)) 1 else 0 }
            OnnxTensor.createTensor(env, LongBuffer.wrap(mascara), forma).use { tM ->
                val entradas = HashMap<String, OnnxTensor>()
                for (n in s.inputNames) entradas[n] = if (n.contains("mask")) tM else tIds
                s.run(entradas).use { r -> return normalizado(saida(s, r)) }
            }
        }
    }

    companion object {
        fun cos(a: FloatArray, b: FloatArray): Float {
            var d = 0f
            for (i in a.indices) d += a[i] * b[i]
            return d
        }

        /** Baixa uma imagem pequena (miniatura de busca). null se falhar. */
        fun baixarImagem(url: String, limite: Int = 3_000_000): Bitmap? = try {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = 6000
            c.readTimeout = 8000
            c.instanceFollowRedirects = true
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")
            c.inputStream.use { ent ->
                val bytes = ent.readNBytesCompat(limite)
                val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
                var amostra = 1
                while (minOf(o.outWidth, o.outHeight) / (amostra * 2) >= 300) amostra *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = amostra })
            }
        } catch (_: Throwable) { null }

        /** Abre a foto do usuário já reduzida. */
        fun abrirFoto(caminho: String): Bitmap? {
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(caminho, o)
            var amostra = 1
            while (minOf(o.outWidth, o.outHeight) / (amostra * 2) >= 400) amostra *= 2
            return BitmapFactory.decodeFile(caminho, BitmapFactory.Options().apply { inSampleSize = amostra })
        }

        private fun java.io.InputStream.readNBytesCompat(limite: Int): ByteArray {
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = read(buf)
                if (n < 0) break
                total += n
                if (total > limite) error("imagem grande demais")
                out.write(buf, 0, n)
            }
            return out.toByteArray()
        }
    }
}
