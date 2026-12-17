package com.d4v1k1ngg.augpt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.FloatBuffer
import java.nio.LongBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * A voz do AuGPT no Android: Supertonic 3 (Supertone, ONNX), a mesma do desktop (src/fala/voz.js).
 * O texto chega já preparado e convertido em ids pelo JavaScript (src/supertonic.js); aqui ficam os quatro
 * modelos ONNX, os passos de refinamento, o corte das pausas e o AudioTrack.
 *
 * Ajustes ouvidos e aprovados pelo Davi no desktop (09–10/12): 8 passos; a M1 a 1,05×, a F1 a 1,0×;
 * silêncio das pontas aparado e pausas longas limitadas a ~0,2 s.
 */
class Supertonic(private val pasta: File) {
    private val env = OrtEnvironment.getEnvironment()
    private var dp: OrtSession? = null
    private var codificador: OrtSession? = null
    private var vetor: OrtSession? = null
    private var vocoder: OrtSession? = null
    private var taxa = 44100
    private var base = 512
    private var fator = 6
    private var ldim = 24
    private val estilos = HashMap<String, Pair<OnnxTensor, OnnxTensor>>() // voz → (ttl, dp)

    val carregado get() = vocoder != null

    fun carregar(threads: Int) {
        if (carregado) return
        val opc = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(threads)
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        }
        val onnx = File(pasta, "onnx")
        dp = env.createSession(File(onnx, "duration_predictor.onnx").path, opc)
        codificador = env.createSession(File(onnx, "text_encoder.onnx").path, opc)
        vetor = env.createSession(File(onnx, "vector_estimator.onnx").path, opc)
        vocoder = env.createSession(File(onnx, "vocoder.onnx").path, opc)
        val cfg = JSONObject(File(onnx, "tts.json").readText())
        cfg.optJSONObject("ae")?.let { taxa = it.optInt("sample_rate", taxa); base = it.optInt("base_chunk_size", base) }
        cfg.optJSONObject("ttl")?.let { fator = it.optInt("chunk_compress_factor", fator); ldim = it.optInt("latent_dim", ldim) }
    }

    fun liberar() {
        estilos.values.forEach { (a, b) -> a.close(); b.close() }
        estilos.clear()
        listOf(dp, codificador, vetor, vocoder).forEach { try { it?.close() } catch (_: Throwable) {} }
        dp = null; codificador = null; vetor = null; vocoder = null
    }

    val taxaDeAmostragem get() = taxa

    private fun achatar(a: JSONArray, saida: ArrayList<Float>) {
        for (i in 0 until a.length()) {
            val v = a.get(i)
            if (v is JSONArray) achatar(v, saida) else saida.add((v as Number).toFloat())
        }
    }

    private fun tensorDe(o: JSONObject): OnnxTensor {
        val dados = ArrayList<Float>()
        achatar(o.getJSONArray("data"), dados)
        val dimsJ = o.getJSONArray("dims")
        val dims = LongArray(dimsJ.length()) { dimsJ.getLong(it) }
        return OnnxTensor.createTensor(env, FloatBuffer.wrap(dados.toFloatArray()), dims)
    }

    private fun estilo(voz: String): Pair<OnnxTensor, OnnxTensor> = estilos.getOrPut(voz) {
        val j = JSONObject(File(pasta, "voice_styles/$voz.json").readText())
        Pair(tensorDe(j.getJSONObject("style_ttl")), tensorDe(j.getJSONObject("style_dp")))
    }

    private fun f32(dados: FloatArray, vararg dims: Long) = OnnxTensor.createTensor(env, FloatBuffer.wrap(dados), dims)

    /** Um trecho (ids do unicode_indexer) → áudio em PCM float, com as pausas já aparadas. */
    fun sintetizar(ids: LongArray, voz: String, velocidade: Float, passos: Int = 8): FloatArray {
        val (ttl, sdp) = estilo(voz)
        val n = ids.size.toLong()
        OnnxTensor.createTensor(env, LongBuffer.wrap(ids), longArrayOf(1, n)).use { idsT ->
            f32(FloatArray(ids.size) { 1f }, 1, 1, n).use { mascara ->
                val duracao = dp!!.run(mapOf("text_ids" to idsT, "style_dp" to sdp, "text_mask" to mascara)).use { r ->
                    (r.get("duration").get() as OnnxTensor).floatBuffer.get(0)
                } / velocidade
                val (embDados, embForma) = codificador!!.run(mapOf("text_ids" to idsT, "style_ttl" to ttl, "text_mask" to mascara)).use { r ->
                    val t = r.get("text_emb").get() as OnnxTensor
                    val fb = t.floatBuffer
                    val arr = FloatArray(fb.remaining()); fb.get(arr)
                    Pair(arr, t.info.shape)
                }
                val quadros = kotlin.math.ceil(duracao * taxa / (base * fator)).toInt().coerceAtLeast(1)
                val dim = ldim * fator
                val rnd = java.util.Random()
                var latente = FloatArray(dim * quadros) { rnd.nextGaussian().toFloat() }
                OnnxTensor.createTensor(env, FloatBuffer.wrap(embDados), embForma).use { emb ->
                    f32(FloatArray(quadros) { 1f }, 1, 1, quadros.toLong()).use { mascLat ->
                        f32(floatArrayOf(passos.toFloat()), 1).use { total ->
                            for (passo in 0 until passos) {
                                f32(latente, 1, dim.toLong(), quadros.toLong()).use { lat ->
                                    f32(floatArrayOf(passo.toFloat()), 1).use { atual ->
                                        vetor!!.run(
                                            mapOf(
                                                "noisy_latent" to lat, "text_emb" to emb, "style_ttl" to ttl, "text_mask" to mascara,
                                                "latent_mask" to mascLat, "total_step" to total, "current_step" to atual,
                                            ),
                                        ).use { r ->
                                            val fb = (r.get("denoised_latent").get() as OnnxTensor).floatBuffer
                                            latente = FloatArray(fb.remaining()); fb.get(latente)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                val wav = f32(latente, 1, dim.toLong(), quadros.toLong()).use { lat ->
                    vocoder!!.run(mapOf("latent" to lat)).use { r ->
                        val fb = (r.get("wav_tts").get() as OnnxTensor).floatBuffer
                        val arr = FloatArray(fb.remaining()); fb.get(arr); arr
                    }
                }
                val util = min(wav.size, (duracao * taxa).toInt())
                return apararPausas(wav.copyOf(util), taxa)
            }
        }
    }

    companion object {
        /**
         * Igual ao apararPausas do desktop: janelas de 20 ms; quieto = 22 dB abaixo do nível da fala; pontas com
         * 0,03 s; pausas internas com no máximo `maxima` s; `depois` s de silêncio no fim (emenda com o próximo trecho).
         */
        fun apararPausas(pcm: FloatArray, taxa: Int, maxima: Double = 0.2, ponta: Double = 0.03, depois: Double = 0.25, abaixoDb: Double = 22.0): FloatArray {
            val jan = (taxa * 0.02).roundToInt()
            val n = pcm.size / jan
            if (n < 3) return pcm
            val rms = DoubleArray(n) { j ->
                var s = 0.0
                for (k in j * jan until (j + 1) * jan) s += pcm[k].toDouble() * pcm[k]
                sqrt(s / jan)
            }
            val nivel = rms.sortedArray()[(n * 0.9).toInt()]
            val limiar = nivel * Math.pow(10.0, -abaixoDb / 20)
            val quieta = BooleanArray(n) { rms[it] < limiar }
            val primeira = quieta.indexOfFirst { !it }
            if (primeira < 0) return pcm
            val ultima = quieta.indexOfLast { !it }
            val meia = max(1, (maxima / 0.04).roundToInt())
            val pontaJ = max(1, (ponta / 0.02).roundToInt())
            val manter = ArrayList<IntArray>()
            var ini = max(0, primeira - pontaJ)
            var j = primeira
            while (j <= ultima) {
                if (!quieta[j]) { j++; continue }
                var k = j
                while (k <= ultima && quieta[k]) k++
                if (k - j > 2 * meia) {
                    manter.add(intArrayOf(ini * jan, (j + meia) * jan))
                    ini = k - meia
                }
                j = k
            }
            manter.add(intArrayOf(ini * jan, min(n, ultima + 1 + pontaJ) * jan))
            val fade = (taxa * 0.01).roundToInt()
            val total = manter.sumOf { it[1] - it[0] }
            val saida = FloatArray(total + (taxa * depois).roundToInt())
            var o = 0
            for (t in manter) {
                val a = t[0]; val b = t[1]
                for (q in a until b) {
                    val d = min(q - a, b - 1 - q)
                    saida[o + q - a] = if (d < fade) pcm[q] * d / fade else pcm[q]
                }
                o += b - a
            }
            return saida
        }

        fun novoAudioTrack(taxa: Int): AudioTrack {
            val tamanho = AudioTrack.getMinBufferSize(taxa, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT) * 4
            return AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(taxa).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(tamanho)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
        }
    }
}
