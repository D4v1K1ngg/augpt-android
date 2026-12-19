package com.d4v1k1ngg.augpt

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.media.MediaMuxer
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import org.json.JSONObject
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/**
 * Momentos nos vídeos (como o Video Moment Finder do Google AI Edge Gallery): o vídeo é cortado em trechos
 * de 2 s; cada trecho (2 quadros + o som de cada um) vira um vetor do EmbeddingGemma 2. Uma frase
 * ("final da partida") vira outro vetor e os trechos mais parecidos são os momentos.
 */
object Momentos {
    private const val JANELA_MS = 2000L
    private const val QUADROS = 2
    private const val TAXA = 16000

    @Volatile var cancelar = false
    @Volatile var trabalhando: String? = null

    fun raiz(ctx: Context) = File(ctx.filesDir, "momentos").apply { mkdirs() }
    fun pasta(ctx: Context, id: String) = File(raiz(ctx), id)

    /** Copia o vídeo escolhido para o app (para tocar e cortar sem depender da galeria). */
    fun importar(ctx: Context, uri: Uri, nome: String): JSObject {
        val id = "v${System.currentTimeMillis()}"
        val dir = pasta(ctx, id).apply { mkdirs() }
        val video = File(dir, "video.mp4")
        ctx.contentResolver.openInputStream(uri)?.use { i -> video.outputStream().use { i.copyTo(it) } } ?: throw IllegalStateException("Não consegui abrir o vídeo.")
        val r = MediaMetadataRetriever()
        val dur: Long
        try {
            r.setDataSource(video.absolutePath)
            dur = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            val capa = if (Build.VERSION.SDK_INT >= 27) r.getScaledFrameAtTime(minOf(1_000_000L, dur * 500L), MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 480, 480) else r.frameAtTime
            capa?.let { b -> File(dir, "capa.jpg").outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 82, it) }; b.recycle() }
        } finally { r.release() }
        if (dur <= 0) { dir.deleteRecursively(); throw IllegalStateException("Esse arquivo não parece um vídeo.") }
        val meta = JSONObject().put("id", id).put("nome", nome).put("duracao", dur).put("criado", System.currentTimeMillis()).put("indexado", false)
        File(dir, "meta.json").writeText(meta.toString())
        return info(ctx, id)!!
    }

    fun info(ctx: Context, id: String): JSObject? {
        val dir = pasta(ctx, id)
        val m = File(dir, "meta.json").takeIf { it.exists() } ?: return null
        val j = JSONObject(m.readText())
        return JSObject().put("id", id).put("nome", j.optString("nome")).put("duracao", j.optLong("duracao"))
            .put("criado", j.optLong("criado")).put("indexado", j.optBoolean("indexado") && File(dir, "indice.bin").exists())
            .put("comAudio", j.optBoolean("comAudio"))
            .put("video", File(dir, "video.mp4").absolutePath).put("capa", File(dir, "capa.jpg").absolutePath)
            .put("processando", trabalhando == id)
    }

    fun lista(ctx: Context): JSArray {
        val a = JSArray()
        raiz(ctx).listFiles()?.filter { it.isDirectory }?.sortedByDescending { it.name }?.forEach { d -> info(ctx, d.name)?.let { a.put(it) } }
        return a
    }

    /* ------------------------------ som do vídeo (16 kHz mono) ------------------------------ */

    /** Decodifica a trilha de áudio inteira para 16 kHz mono (até 20 min). null se o vídeo não tiver som. */
    private fun audio16k(caminho: String): ShortArray? {
        val ex = MediaExtractor()
        try {
            ex.setDataSource(caminho)
            val faixa = (0 until ex.trackCount).firstOrNull { ex.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true } ?: return null
            val fmt = ex.getTrackFormat(faixa)
            ex.selectTrack(faixa)
            val codec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME)!!)
            codec.configure(fmt, null, null, 0)
            codec.start()
            var taxa = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            var canais = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            var mono = ShortArray(1 shl 20)
            var tam = 0
            val info = MediaCodec.BufferInfo()
            var fimEntrada = false
            val limite = 20 * 60 * 48000
            while (true) {
                if (!fimEntrada) {
                    val ib = codec.dequeueInputBuffer(5000)
                    if (ib >= 0) {
                        val buf = codec.getInputBuffer(ib)!!
                        val n = ex.readSampleData(buf, 0)
                        if (n < 0) { codec.queueInputBuffer(ib, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); fimEntrada = true }
                        else { codec.queueInputBuffer(ib, 0, n, ex.sampleTime, 0); ex.advance() }
                    }
                }
                val ob = codec.dequeueOutputBuffer(info, 5000)
                if (ob == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val f = codec.outputFormat
                    taxa = f.getInteger(MediaFormat.KEY_SAMPLE_RATE); canais = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                } else if (ob >= 0) {
                    val buf = codec.getOutputBuffer(ob)!!.order(ByteOrder.LITTLE_ENDIAN)
                    buf.position(info.offset); buf.limit(info.offset + info.size)
                    val s = buf.asShortBuffer()
                    while (s.remaining() >= canais) {
                        var soma = 0
                        repeat(canais) { soma += s.get() }
                        if (tam == mono.size) mono = mono.copyOf(mono.size * 2)
                        mono[tam++] = (soma / canais).toShort()
                    }
                    codec.releaseOutputBuffer(ob, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0 || tam > limite) break
                }
            }
            codec.stop(); codec.release()
            if (tam == 0) return null
            // reamostra para 16 kHz (linear)
            val n = (tam.toLong() * TAXA / taxa).toInt()
            return ShortArray(n) { i ->
                val p = i.toDouble() * taxa / TAXA
                val a = p.toInt().coerceAtMost(tam - 1)
                val b = (a + 1).coerceAtMost(tam - 1)
                val f = p - a
                (mono[a] * (1 - f) + mono[b] * f).roundToInt().toShort()
            }
        } catch (_: Throwable) {
            return null
        } finally { ex.release() }
    }

    /* ------------------------------ indexar ------------------------------ */

    fun indexar(ctx: Context, id: String, aoProgresso: (Int, Int) -> Unit) {
        val dir = pasta(ctx, id)
        val video = File(dir, "video.mp4")
        val meta = JSONObject(File(dir, "meta.json").readText())
        val dur = meta.optLong("duracao")
        trabalhando = id
        cancelar = false
        try {
            val som = audio16k(video.absolutePath)
            val janelas = ((dur + JANELA_MS - 1) / JANELA_MS).toInt().coerceAtLeast(1)
            val r = MediaMetadataRetriever()
            r.setDataSource(video.absolutePath)
            val tmp = File(dir, "indice.tmp")
            var feitas = 0
            try {
                DataOutputStream(tmp.outputStream().buffered()).use { out ->
                    out.writeInt(0); out.writeInt(Embed2.DIM) // quantidade escrita no fim
                    for (j in 0 until janelas) {
                        if (cancelar) throw InterruptedException("cancelado")
                        val ini = j * JANELA_MS
                        val fim = minOf(dur, ini + JANELA_MS)
                        val partes = ArrayList<Any>()
                        for (q in 0 until QUADROS) {
                            val t = if (QUADROS == 1) ini else ini + (fim - ini - 1) * q / (QUADROS - 1)
                            val b = (if (Build.VERSION.SDK_INT >= 27) r.getScaledFrameAtTime(t * 1000, MediaMetadataRetriever.OPTION_CLOSEST, 512, 512) else r.getFrameAtTime(t * 1000)) ?: continue
                            val img = Embed2.jpeg(b, 80); b.recycle()
                            val rotulo = "%02d:%02d".format(t / 60000, (t / 1000) % 60)
                            if (som != null) {
                                // o som em volta deste quadro (metade da janela)
                                val a0 = (ini + (fim - ini) * q / QUADROS) * TAXA / 1000
                                val a1 = (ini + (fim - ini) * (q + 1) / QUADROS) * TAXA / 1000
                                if (a0 < som.size && a1 > a0) {
                                    partes.add(rotulo); partes.add(som.copyOfRange(a0.toInt(), minOf(a1.toInt(), som.size)))
                                }
                                partes.add(rotulo)
                            }
                            partes.add(img)
                        }
                        if (partes.none { it is ByteArray }) continue
                        val v = Embed2.conteudo(ctx, partes)
                        out.writeLong(ini); out.writeLong(fim)
                        out.write(ByteArray(v.size) { (v[it] * 127f).roundToInt().coerceIn(-127, 127).toByte() })
                        feitas++
                        aoProgresso(j + 1, janelas)
                    }
                }
            } finally { r.release() }
            // grava a quantidade no começo do arquivo
            java.io.RandomAccessFile(tmp, "rw").use { it.seek(0); it.writeInt(feitas) }
            tmp.renameTo(File(dir, "indice.bin"))
            meta.put("indexado", true).put("comAudio", som != null)
            File(dir, "meta.json").writeText(meta.toString())
        } finally {
            trabalhando = null
        }
    }

    /* ------------------------------ buscar ------------------------------ */

    fun buscar(ctx: Context, id: String, texto: String, k: Int): JSArray {
        val dir = pasta(ctx, id)
        val q = Embed2.texto(ctx, texto)
        val itens = ArrayList<Triple<Long, Long, Float>>()
        DataInputStream(File(dir, "indice.bin").inputStream().buffered()).use { inp ->
            val n = inp.readInt(); val dim = inp.readInt()
            val v = ByteArray(dim)
            repeat(n) {
                val ini = inp.readLong(); val fim = inp.readLong()
                inp.readFully(v)
                var d = 0f
                for (i in 0 until minOf(dim, q.size)) d += q[i] * v[i]
                itens.add(Triple(ini, fim, d / 127f))
            }
        }
        val melhores = itens.sortedByDescending { it.third }.take(k)
        val r = MediaMetadataRetriever()
        val out = JSArray()
        val quadros = File(dir, "quadros").apply { mkdirs() }
        try {
            r.setDataSource(File(dir, "video.mp4").absolutePath)
            for ((ini, fim, nota) in melhores) {
                val f = File(quadros, "$ini.jpg")
                if (!f.exists()) {
                    val b = (if (Build.VERSION.SDK_INT >= 27) r.getScaledFrameAtTime(ini * 1000, MediaMetadataRetriever.OPTION_CLOSEST, 360, 360) else r.getFrameAtTime(ini * 1000)) ?: continue
                    f.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 80, it) }; b.recycle()
                }
                out.put(JSObject().put("inicio", ini).put("fim", fim).put("nota", nota.toDouble()).put("quadro", f.absolutePath))
            }
        } finally { r.release() }
        return out
    }

    /* ------------------------------ salvar clipe ------------------------------ */

    /**
     * Corta o trecho sem recodificar (copia as amostras): começa no quadro-chave anterior a "ini", então pode
     * vir um pouquinho antes. Salva em Filmes/AuGPT.
     */
    fun salvarClipe(ctx: Context, id: String, ini: Long, fim: Long): String {
        val dir = pasta(ctx, id)
        val origem = File(dir, "video.mp4")
        val saida = File(ctx.cacheDir, "clipe-${System.currentTimeMillis()}.mp4")
        val ex = MediaExtractor()
        ex.setDataSource(origem.absolutePath)
        val mux = MediaMuxer(saida.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            val mapa = HashMap<Int, Int>()
            for (i in 0 until ex.trackCount) {
                val f = ex.getTrackFormat(i)
                val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("video/") || mime.startsWith("audio/")) { ex.selectTrack(i); mapa[i] = mux.addTrack(f) }
            }
            try {
                val r = MediaMetadataRetriever(); r.setDataSource(origem.absolutePath)
                r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull()?.let { mux.setOrientationHint(it) }
                r.release()
            } catch (_: Throwable) {}
            mux.start()
            ex.seekTo(ini * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val buf = ByteBuffer.allocate(4 * 1024 * 1024)
            val info = MediaCodec.BufferInfo()
            var base = -1L
            while (true) {
                val n = ex.readSampleData(buf, 0)
                if (n < 0) break
                val t = ex.sampleTime
                if (t > fim * 1000) break
                if (base < 0) base = t
                info.set(0, n, t - base, if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                mapa[ex.sampleTrackIndex]?.let { mux.writeSampleData(it, buf, info) }
                ex.advance()
            }
        } finally {
            try { mux.stop() } catch (_: Throwable) {}
            mux.release(); ex.release()
        }
        val nome = "AuGPT-momento-${System.currentTimeMillis()}.mp4"
        if (Build.VERSION.SDK_INT >= 29) {
            val v = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, nome)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/AuGPT")
            }
            val uri = ctx.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("Não consegui salvar o clipe.")
            ctx.contentResolver.openOutputStream(uri)?.use { o -> saida.inputStream().use { it.copyTo(o) } }
            saida.delete()
            return "Filmes/AuGPT/$nome"
        } else {
            @Suppress("DEPRECATION")
            val d = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES), "AuGPT").apply { mkdirs() }
            saida.copyTo(File(d, nome), true); saida.delete()
            return "Filmes/AuGPT/$nome"
        }
    }
}
