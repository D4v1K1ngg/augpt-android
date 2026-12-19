package com.d4v1k1ngg.augpt

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.util.zip.ZipInputStream

/**
 * Mangá: importa um capítulo (imagens, CBZ/ZIP ou PDF) para páginas JPEG na pasta do app
 * e lê o texto de cada página com a posição de cada bloco (para traduzir dentro dos balões).
 */
object Manga {
    private val EXT_IMG = Regex("\\.(jpe?g|png|webp|gif|bmp|avif)$", RegexOption.IGNORE_CASE)
    private const val LARGURA_MAX = 1600

    fun pasta(ctx: Context, id: String) = File(ctx.filesDir, "manga/$id")

    /** Ordem "natural": página 2 antes da 10. */
    private fun chaveNatural(s: String): String =
        Regex("\\d+").replace(s.lowercase()) { it.value.padStart(8, '0') }

    private fun nomeDe(ctx: Context, uri: Uri): String = try {
        ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    } catch (_: Throwable) { null } ?: (uri.lastPathSegment ?: "pagina")

    /** Importa as URIs escolhidas (ou arquivos já no celular) como um capítulo. */
    fun importar(ctx: Context, fontes: List<Pair<String, () -> java.io.InputStream?>>, progresso: (String) -> Unit): JSObject {
        val id = "m${System.currentTimeMillis()}"
        val dir = pasta(ctx, id).apply { mkdirs() }
        val tmp = File(ctx.cacheDir, "manga-$id").apply { mkdirs() }
        val paginas = mutableListOf<File>()
        var titulo = ""
        try {
            // imagens soltas: em ordem de nome
            val ordenadas = fontes.sortedBy { chaveNatural(it.first) }
            for ((nome, abrir) in ordenadas) {
                if (titulo.isEmpty()) titulo = nome.substringBeforeLast('.')
                val baixo = nome.lowercase()
                when {
                    baixo.endsWith(".cbz") || baixo.endsWith(".zip") -> {
                        progresso("Abrindo $nome…")
                        val extraidas = mutableListOf<File>()
                        abrir()?.use { ins ->
                            ZipInputStream(ins.buffered()).use { z ->
                                var e = z.nextEntry
                                var n = 0
                                while (e != null) {
                                    if (!e.isDirectory && EXT_IMG.containsMatchIn(e.name) && !e.name.contains("__MACOSX")) {
                                        val f = File(tmp, "z${n++}_" + e.name.substringAfterLast('/').replace(Regex("[^\\w.\\-]"), "_"))
                                        f.outputStream().use { z.copyTo(it) }
                                        extraidas.add(f)
                                        // guarda o nome original para ordenar
                                        f.setLastModified(0)
                                        nomesZip[f.name] = e.name
                                    }
                                    e = z.nextEntry
                                }
                            }
                        }
                        extraidas.sortedBy { chaveNatural(nomesZip[it.name] ?: it.name) }.forEachIndexed { i, f ->
                            progresso("Preparando página ${i + 1} de ${extraidas.size}…")
                            BitmapFactory.decodeFile(f.absolutePath)?.let { salvarPaginas(it, dir, paginas) }
                            f.delete()
                        }
                    }
                    baixo.endsWith(".pdf") -> {
                        progresso("Abrindo $nome…")
                        val f = File(tmp, "doc.pdf")
                        abrir()?.use { ins -> f.outputStream().use { ins.copyTo(it) } }
                        ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                            PdfRenderer(pfd).use { pdf ->
                                for (i in 0 until pdf.pageCount) {
                                    progresso("Preparando página ${i + 1} de ${pdf.pageCount}…")
                                    pdf.openPage(i).use { p ->
                                        val w = 1400
                                        val h = (w.toFloat() * p.height / p.width).toInt().coerceAtLeast(1)
                                        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                                        bmp.eraseColor(Color.WHITE)
                                        p.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                        salvarPaginas(bmp, dir, paginas)
                                    }
                                }
                            }
                        }
                        f.delete()
                    }
                    else -> {
                        progresso("Preparando página ${paginas.size + 1}…")
                        val f = File(tmp, "img")
                        abrir()?.use { ins -> f.outputStream().use { ins.copyTo(it) } }
                        BitmapFactory.decodeFile(f.absolutePath)?.let { salvarPaginas(it, dir, paginas) }
                        f.delete()
                    }
                }
            }
        } finally {
            tmp.deleteRecursively()
            nomesZip.clear()
        }
        if (paginas.isEmpty()) {
            dir.deleteRecursively()
            throw IllegalStateException("Nenhuma imagem encontrada (use imagens, CBZ, ZIP ou PDF).")
        }
        val lista = JSArray()
        val tamanhos = JSArray()
        paginas.forEach { f ->
            lista.put(f.absolutePath)
            val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(f.absolutePath, o)
            tamanhos.put(JSObject().put("l", o.outWidth).put("a", o.outHeight))
        }
        return JSObject().put("id", id).put("titulo", titulo.ifBlank { "Capítulo" }).put("paginas", lista).put("tamanhos", tamanhos)
    }

    private val nomesZip = HashMap<String, String>()

    /** Reduz páginas muito largas e corta tiras longas (webtoon) em pedaços, de preferência num espaço vazio. */
    private fun salvarPaginas(original: Bitmap, dir: File, paginas: MutableList<File>) {
        var bmp = original
        if (bmp.width > LARGURA_MAX) {
            val r = Bitmap.createScaledBitmap(bmp, LARGURA_MAX, (bmp.height.toLong() * LARGURA_MAX / bmp.width).toInt().coerceAtLeast(1), true)
            if (r != bmp) bmp.recycle()
            bmp = r
        }
        val w = bmp.width
        var y = 0
        while (y < bmp.height) {
            var fim = bmp.height
            if (bmp.height - y > (w * 3.2).toInt()) fim = corteVazio(bmp, y + (w * 1.6).toInt(), y + (w * 3).toInt())
            val pedaco = Bitmap.createBitmap(bmp, 0, y, w, fim - y)
            val f = File(dir, "p%04d.jpg".format(paginas.size + 1))
            f.outputStream().use { pedaco.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            if (pedaco != bmp) pedaco.recycle()
            paginas.add(f)
            y = fim
        }
        bmp.recycle()
    }

    /** A linha mais "lisa" (cor única) entre de e ate: corta ali para não partir um balão. */
    private fun corteVazio(bmp: Bitmap, de: Int, ate: Int): Int {
        val w = bmp.width
        val linha = IntArray(w)
        var melhor = (de + ate) / 2
        var menor = Double.MAX_VALUE
        var y = de
        while (y < ate.coerceAtMost(bmp.height - 1)) {
            bmp.getPixels(linha, 0, w, 0, y, w, 1)
            var soma = 0.0
            var soma2 = 0.0
            var n = 0
            var x = 0
            while (x < w) {
                val c = linha[x]
                val l = (Color.red(c) * 0.3 + Color.green(c) * 0.59 + Color.blue(c) * 0.11)
                soma += l; soma2 += l * l; n++
                x += 3
            }
            val media = soma / n
            val variancia = soma2 / n - media * media
            if (variancia < menor) { menor = variancia; melhor = y }
            if (variancia < 4) return y
            y += 2
        }
        return melhor
    }

    private fun leitor(idioma: String): TextRecognizer = when (idioma) {
        "ja" -> TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
        "ko" -> TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
        "zh" -> TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
        else -> TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    /** Texto da página com a caixa de cada bloco e linha (em pixels da imagem). */
    fun ler(caminho: String, idioma: String): JSObject {
        val bmp = BitmapFactory.decodeFile(caminho) ?: throw IllegalStateException("Não consegui abrir a página.")
        val l = leitor(idioma)
        try {
            val r = Tasks.await(l.process(InputImage.fromBitmap(bmp, 0)))
            val blocos = JSArray()
            r.textBlocks.forEach { b ->
                val bb = b.boundingBox ?: return@forEach
                val linhas = JSArray()
                b.lines.forEach { ln ->
                    val lb = ln.boundingBox ?: return@forEach
                    linhas.put(JSObject().put("t", ln.text).put("x", lb.left).put("y", lb.top).put("w", lb.width()).put("h", lb.height())
                        .put("ang", ln.angle.toDouble()))
                }
                blocos.put(JSObject().put("t", b.text).put("x", bb.left).put("y", bb.top).put("w", bb.width()).put("h", bb.height()).put("linhas", linhas))
            }
            return JSObject().put("largura", bmp.width).put("altura", bmp.height).put("blocos", blocos)
        } finally {
            l.close()
            bmp.recycle()
        }
    }
}
