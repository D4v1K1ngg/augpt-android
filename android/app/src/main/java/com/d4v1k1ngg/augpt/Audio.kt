package com.d4v1k1ngg.augpt

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaRecorder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Áudio para o Gemma 4: tudo vira WAV PCM 16 kHz mono (o formato que o modelo espera).
 *  - converter(): qualquer arquivo que o Android decodifica (m4a, mp3, ogg/opus do WhatsApp, wav, aac, vídeo)
 *    → pedaços WAV de até N segundos (o modelo entende melhor trechos curtos);
 *  - Gravador: grava do microfone já em 16 kHz mono.
 */
object Audio {
    const val TAXA = 16000

    /** Decodifica e converte. Devolve (arquivos WAV, duração em segundos). */
    fun converter(entrada: File, pastaSaida: File, segundosPorPedaco: Int, limiteSegundos: Int = 3600): Pair<List<File>, Double> {
        val pcm = decodificarMono16k(entrada, limiteSegundos)
        pastaSaida.mkdirs()
        val porPedaco = TAXA * segundosPorPedaco
        val saidas = ArrayList<File>()
        var i = 0
        var n = 0
        while (i < pcm.size) {
            val fim = min(pcm.size, i + porPedaco)
            // pedaço final muito curto (< 1 s) vai junto com o anterior
            val corte = if (pcm.size - fim in 1 until TAXA) pcm.size else fim
            val f = File(pastaSaida, "parte-%03d.wav".format(n++))
            escreverWav(f, pcm, i, corte)
            saidas.add(f)
            i = corte
        }
        return saidas to pcm.size.toDouble() / TAXA
    }

    private fun decodificarMono16k(entrada: File, limiteSegundos: Int): ShortArray {
        val ex = MediaExtractor()
        ex.setDataSource(entrada.absolutePath)
        val faixa = (0 until ex.trackCount).firstOrNull { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true }
            ?: error("O arquivo não tem áudio.")
        ex.selectTrack(faixa)
        val fmt = ex.getTrackFormat(faixa)
        val mime = fmt.getString(MediaFormat.KEY_MIME)!!
        var taxa = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        var canais = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
        val codec = MediaCodec.createDecoderByType(mime)
        codec.configure(fmt, null, null, 0)
        codec.start()
        val mono = ShortArrayBuilder()
        val info = MediaCodec.BufferInfo()
        var fimEntrada = false
        var fimSaida = false
        var pcmFloat = false
        val maxAmostras = limiteSegundos.toLong() * 48000
        try {
            while (!fimSaida) {
                if (!fimEntrada) {
                    val ib = codec.dequeueInputBuffer(10_000)
                    if (ib >= 0) {
                        val buf = codec.getInputBuffer(ib)!!
                        val n = ex.readSampleData(buf, 0)
                        if (n < 0) {
                            codec.queueInputBuffer(ib, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            fimEntrada = true
                        } else {
                            codec.queueInputBuffer(ib, 0, n, ex.sampleTime, 0)
                            ex.advance()
                        }
                    }
                }
                val ob = codec.dequeueOutputBuffer(info, 10_000)
                when {
                    ob == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val of = codec.outputFormat
                        taxa = of.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        canais = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        pcmFloat = of.containsKey(MediaFormat.KEY_PCM_ENCODING) && of.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
                    }
                    ob >= 0 -> {
                        val buf = codec.getOutputBuffer(ob)!!.order(ByteOrder.LITTLE_ENDIAN)
                        buf.position(info.offset)
                        buf.limit(info.offset + info.size)
                        if (pcmFloat) {
                            val fb = buf.asFloatBuffer()
                            while (fb.remaining() >= canais) {
                                var s = 0f
                                repeat(canais) { s += fb.get() }
                                mono.add((s / canais * 32767f).toInt().coerceIn(-32768, 32767).toShort())
                            }
                        } else {
                            val sb = buf.asShortBuffer()
                            while (sb.remaining() >= canais) {
                                var s = 0
                                repeat(canais) { s += sb.get() }
                                mono.add((s / canais).toShort())
                            }
                        }
                        codec.releaseOutputBuffer(ob, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) fimSaida = true
                        if (mono.size > maxAmostras) fimSaida = true
                    }
                }
            }
        } finally {
            try { codec.stop() } catch (_: Throwable) {}
            codec.release()
            ex.release()
        }
        return reamostrar(mono.toArray(), taxa, TAXA)
    }

    /** Reamostragem linear (suficiente para voz). */
    fun reamostrar(x: ShortArray, de: Int, para: Int): ShortArray {
        if (de == para || x.isEmpty()) return x
        val n = (x.size.toLong() * para / de).toInt()
        val r = de.toDouble() / para
        return ShortArray(n) { i ->
            val p = i * r
            val a = p.toInt()
            val f = p - a
            val s0 = x[min(a, x.size - 1)]
            val s1 = x[min(a + 1, x.size - 1)]
            (s0 + (s1 - s0) * f).toInt().toShort()
        }
    }

    fun escreverWav(f: File, pcm: ShortArray, de: Int, ate: Int) {
        val n = ate - de
        val bb = ByteBuffer.allocate(44 + n * 2).order(ByteOrder.LITTLE_ENDIAN)
        bb.put("RIFF".toByteArray()); bb.putInt(36 + n * 2); bb.put("WAVE".toByteArray())
        bb.put("fmt ".toByteArray()); bb.putInt(16); bb.putShort(1); bb.putShort(1)
        bb.putInt(TAXA); bb.putInt(TAXA * 2); bb.putShort(2); bb.putShort(16)
        bb.put("data".toByteArray()); bb.putInt(n * 2)
        for (i in de until ate) bb.putShort(pcm[i])
        f.writeBytes(bb.array())
    }

    private class ShortArrayBuilder {
        private var a = ShortArray(1 shl 16)
        var size = 0
            private set
        fun add(v: Short) {
            if (size == a.size) a = a.copyOf(a.size * 2)
            a[size++] = v
        }
        fun toArray(): ShortArray = a.copyOf(size)
    }

    /* ------------------------------ gravar do microfone ------------------------------ */

    class Gravador(private val saida: File, private val aoNivel: (Float) -> Unit) {
        @Volatile private var gravando = false
        private var rec: AudioRecord? = null
        private var fio: Thread? = null
        private val dados = ByteArrayOutputStream()
        var amostras = 0L
            private set

        @SuppressLint("MissingPermission")
        fun iniciar() {
            val min = AudioRecord.getMinBufferSize(TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val r = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, max(min, TAXA))
            if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); error("Não consegui abrir o microfone.") }
            rec = r
            gravando = true
            r.startRecording()
            fio = Thread {
                val buf = ShortArray(TAXA / 10) // 100 ms
                val bytes = ByteBuffer.allocate(buf.size * 2).order(ByteOrder.LITTLE_ENDIAN)
                while (gravando) {
                    val n = r.read(buf, 0, buf.size)
                    if (n <= 0) continue
                    bytes.clear()
                    var soma = 0.0
                    for (i in 0 until n) { bytes.putShort(buf[i]); soma += buf[i].toDouble() * buf[i] }
                    synchronized(dados) { dados.write(bytes.array(), 0, n * 2) }
                    amostras += n
                    aoNivel((sqrt(soma / n) / 8000.0).coerceIn(0.0, 1.0).toFloat())
                }
            }.apply { start() }
        }

        /** Para e grava o WAV. Devolve a duração em segundos. */
        fun parar(): Double {
            gravando = false
            fio?.join(1500)
            try { rec?.stop() } catch (_: Throwable) {}
            rec?.release()
            rec = null
            val pcm = synchronized(dados) { dados.toByteArray() }
            saida.parentFile?.mkdirs()
            RandomAccessFile(saida, "rw").use { f ->
                f.setLength(0)
                val h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
                h.put("RIFF".toByteArray()); h.putInt(36 + pcm.size); h.put("WAVE".toByteArray())
                h.put("fmt ".toByteArray()); h.putInt(16); h.putShort(1); h.putShort(1)
                h.putInt(TAXA); h.putInt(TAXA * 2); h.putShort(2); h.putShort(16)
                h.put("data".toByteArray()); h.putInt(pcm.size)
                f.write(h.array())
                f.write(pcm)
            }
            return pcm.size / 2.0 / TAXA
        }

        fun cancelar() {
            gravando = false
            fio?.join(1000)
            try { rec?.stop() } catch (_: Throwable) {}
            rec?.release()
            rec = null
        }
    }

    @Suppress("unused")
    private fun pico(x: ShortArray) = x.maxOfOrNull { abs(it.toInt()) } ?: 0
}
