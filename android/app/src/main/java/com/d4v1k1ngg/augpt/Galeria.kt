package com.d4v1k1ngg.augpt

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import kotlin.math.roundToInt

/**
 * Galeria por sentido: um vetor do MobileCLIP para cada foto do celular (int8, 512 números), guardado no
 * app. A busca compara o vetor do texto ("controle do ar-condicionado") com todos. Nada sai do celular.
 */
class Galeria(private val ctx: Context, nome: String = "indice") {
    private val pasta = File(ctx.filesDir, "galeria").apply { mkdirs() }
    private val arquivo = File(pasta, "$nome.bin")
    private val temporario = File(pasta, "$nome.tmp")

    class Item(val id: Long, val data: Long, val v: ByteArray)

    private var itens: MutableList<Item>? = null
    @Volatile var cancelar = false
    @Volatile var trabalhando = false

    fun carregar(): MutableList<Item> {
        itens?.let { return it }
        val l = ArrayList<Item>()
        if (arquivo.exists()) try {
            DataInputStream(arquivo.inputStream().buffered()).use { inp ->
                val n = inp.readInt()
                val dim = inp.readInt()
                repeat(n) {
                    val id = inp.readLong()
                    val data = inp.readLong()
                    val v = ByteArray(dim)
                    inp.readFully(v)
                    l.add(Item(id, data, v))
                }
            }
        } catch (_: Throwable) { l.clear() }
        itens = l
        return l
    }

    @Synchronized
    fun salvar() {
        val l = itens ?: return
        val tmp = temporario
        DataOutputStream(tmp.outputStream().buffered()).use { out ->
            out.writeInt(l.size)
            out.writeInt(l.firstOrNull()?.v?.size ?: 512)
            for (it in l) { out.writeLong(it.id); out.writeLong(it.data); out.write(it.v) }
        }
        tmp.renameTo(arquivo)
    }

    fun apagar() {
        itens = mutableListOf()
        arquivo.delete()
    }

    /** As fotos do aparelho, mais novas primeiro: (id, data). */
    fun fotosDoAparelho(): List<Pair<Long, Long>> {
        val r = ArrayList<Pair<Long, Long>>()
        val campos = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DATE_TAKEN, MediaStore.Images.Media.DATE_ADDED)
        ctx.contentResolver.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, campos, null, null, "${MediaStore.Images.Media.DATE_ADDED} DESC")?.use { c ->
            while (c.moveToNext()) {
                val tomada = c.getLong(1)
                r.add(c.getLong(0) to (if (tomada > 0) tomada else c.getLong(2) * 1000))
            }
        }
        return r
    }

    fun uri(id: Long): Uri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)

    fun miniatura(id: Long, lado: Int): Bitmap? = try {
        if (Build.VERSION.SDK_INT >= 29) ctx.contentResolver.loadThumbnail(uri(id), Size(lado, lado), null)
        else ctx.contentResolver.openInputStream(uri(id))?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 4 }) }
    } catch (_: Throwable) { null }

    private fun quantizar(v: FloatArray) = ByteArray(v.size) { (v[it] * 127f).roundToInt().coerceIn(-127, 127).toByte() }

    /**
     * Indexa as fotos que faltam (mais novas primeiro). aoProgresso(feitas, total). Tira do índice as que
     * foram apagadas do celular.
     */
    fun indexar(vetorizar: (Bitmap) -> FloatArray, lado: Int, aoProgresso: (Int, Int) -> Unit) {
        if (trabalhando) return
        trabalhando = true
        cancelar = false
        try {
            val l = carregar()
            val noAparelho = fotosDoAparelho()
            val existem = noAparelho.map { it.first }.toHashSet()
            l.removeAll { it.id !in existem }
            val feitos = l.map { it.id }.toHashSet()
            val faltam = noAparelho.filter { it.first !in feitos }
            val total = noAparelho.size
            var desdeSalvar = 0
            aoProgresso(total - faltam.size, total)
            for ((id, data) in faltam) {
                if (cancelar) break
                val b = miniatura(id, lado) ?: continue
                val v = try { vetorizar(b) } catch (_: Throwable) { null }
                b.recycle()
                if (v != null) {
                    synchronized(this) { l.add(Item(id, data, quantizar(v))) }
                    desdeSalvar++
                }
                if (desdeSalvar >= 40) { salvar(); desdeSalvar = 0; aoProgresso(l.size, total) }
            }
            salvar()
            aoProgresso(l.size, total)
        } finally {
            trabalhando = false
        }
    }

    /** As k fotos mais parecidas com o vetor do texto: (id, data, nota). */
    fun buscar(texto: FloatArray, k: Int): List<Triple<Long, Long, Float>> {
        val l = synchronized(this) { carregar().toList() }
        val notas = FloatArray(l.size)
        for (i in l.indices) {
            val v = l[i].v
            var d = 0f
            for (j in texto.indices) d += texto[j] * v[j]
            notas[i] = d / 127f
        }
        return l.indices.sortedByDescending { notas[it] }.take(k).map { Triple(l[it].id, l[it].data, notas[it]) }
    }

    /** Fotos parecidas com uma foto já lida (compara o vetor dela com os outros). */
    fun parecidas(id: Long, k: Int): List<Triple<Long, Long, Float>> {
        val l = synchronized(this) { carregar().toList() }
        val alvo = l.firstOrNull { it.id == id }?.v ?: return emptyList()
        val f = FloatArray(alvo.size) { alvo[it] / 127f }
        return buscar(f, k + 1).filter { it.first != id }.take(k)
    }

    /** Miniatura em arquivo (para a tela mostrar). */
    fun miniaturaEmArquivo(id: Long): File? {
        val f = File(File(ctx.cacheDir, "galeria-mini").apply { mkdirs() }, "$id.jpg")
        if (f.exists()) return f
        val b = miniatura(id, 360) ?: return null
        f.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        b.recycle()
        return f
    }

    /** Cópia da foto em tamanho de anexo (para mandar ao chat). */
    fun copiaParaAnexo(id: Long): File? {
        val f = File(File(ctx.cacheDir, "galeria-anexo").apply { mkdirs() }, "foto-$id.jpg")
        return try {
            ctx.contentResolver.openInputStream(uri(id))?.use { inp -> f.outputStream().use { inp.copyTo(it) } }
            f
        } catch (_: Throwable) { null }
    }

    val quantidade get() = carregar().size
}
