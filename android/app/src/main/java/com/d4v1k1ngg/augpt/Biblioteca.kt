package com.d4v1k1ngg.augpt

import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.random.Random

/**
 * Índice da Biblioteca (conhecimento offline): um arquivo de vetores por documento,
 * em biblioteca/<categoria>/<documento>.vec.
 *
 * Formato: "AUGV" + versão(int) + dimensão(int), depois os vetores em int8 (vetor normalizado × 127).
 * int8 deixa o índice 4× menor que float e a busca por cosseno continua boa.
 */
class Biblioteca(private val raiz: File) {

    private class Doc(val dim: Int, val dados: ByteArray) {
        val n get() = if (dim == 0) 0 else dados.size / dim
    }

    // cache em memória: categoria → (documento → vetores)
    private val cache = HashMap<String, HashMap<String, Doc>>()

    private fun pasta(cat: String) = File(raiz, cat.replace(Regex("[^A-Za-z0-9_-]"), "_"))
    private fun arquivo(cat: String, doc: String) = File(pasta(cat), doc.replace(Regex("[^A-Za-z0-9_-]"), "_") + ".vec")

    /** Acrescenta vetores (já normalizados) ao fim do documento. */
    @Synchronized
    fun acrescentar(cat: String, doc: String, vetores: List<FloatArray>) {
        if (vetores.isEmpty()) return
        val f = arquivo(cat, doc)
        f.parentFile?.mkdirs()
        val dim = vetores[0].size
        val novo = !f.exists() || f.length() == 0L
        DataOutputStream(FileOutputStream(f, true).buffered()).use { o ->
            if (novo) { o.writeBytes("AUGV"); o.writeInt(1); o.writeInt(dim) }
            for (v in vetores) for (x in v) o.writeByte((x * 127f).roundToInt().coerceIn(-127, 127))
        }
        cache[cat]?.remove(doc)
    }

    private fun ler(f: File): Doc? = try {
        DataInputStream(f.inputStream().buffered()).use { i ->
            val m = ByteArray(4)
            i.readFully(m)
            if (String(m) != "AUGV") return null
            i.readInt()
            val dim = i.readInt()
            val resto = (f.length() - 12).toInt()
            val b = ByteArray(resto - resto % max(1, dim))
            i.readFully(b)
            Doc(dim, b)
        }
    } catch (_: Throwable) { null }

    @Synchronized
    private fun docs(cat: String): HashMap<String, Doc> = cache.getOrPut(cat) {
        val h = HashMap<String, Doc>()
        pasta(cat).listFiles { f -> f.name.endsWith(".vec") }?.forEach { f -> ler(f)?.let { h[f.name.removeSuffix(".vec")] = it } }
        h
    }

    data class Achado(val cat: String, val doc: String, val i: Int, val nota: Float)

    /** Os k trechos mais parecidos com a consulta (vetor normalizado) nas categorias pedidas. */
    fun buscar(cats: List<String>, consulta: FloatArray, k: Int): List<Achado> {
        val q = ByteArray(consulta.size) { (consulta[it] * 127f).roundToInt().coerceIn(-127, 127).toByte() }
        val melhores = java.util.PriorityQueue<Achado>(compareBy { it.nota })
        for (cat in cats) for ((doc, d) in docs(cat)) {
            if (d.dim != q.size) continue
            for (j in 0 until d.n) {
                var s = 0
                val base = j * d.dim
                for (x in 0 until d.dim) s += d.dados[base + x] * q[x]
                val nota = s / (127f * 127f)
                if (melhores.size < k) melhores.add(Achado(cat, doc, j, nota))
                else if (nota > melhores.peek()!!.nota) { melhores.poll(); melhores.add(Achado(cat, doc, j, nota)) }
            }
        }
        return melhores.sortedByDescending { it.nota }
    }

    data class Tema(val tamanho: Int, val exemplos: List<Pair<String, Int>>)

    /**
     * Temas da categoria: k-means nos vetores. Cada tema devolve os trechos mais centrais,
     * que o modelo principal lê para escrever a descrição da categoria.
     */
    fun temas(cat: String, k: Int, exemplosPorTema: Int = 3): List<Tema> {
        val todos = ArrayList<Pair<String, Int>>()
        val vets = ArrayList<FloatArray>()
        for ((doc, d) in docs(cat)) for (j in 0 until d.n) {
            todos.add(doc to j)
            vets.add(FloatArray(d.dim) { d.dados[j * d.dim + it] / 127f })
        }
        if (vets.isEmpty()) return emptyList()
        val kk = k.coerceIn(1, vets.size)
        val rnd = Random(7)
        val centros = (0 until kk).map { vets[rnd.nextInt(vets.size)].copyOf() }.toMutableList()
        val grupo = IntArray(vets.size)
        val dim = vets[0].size
        repeat(12) {
            for ((i, v) in vets.withIndex()) {
                var melhor = 0
                var mNota = -9f
                for ((c, cen) in centros.withIndex()) {
                    var s = 0f
                    for (x in 0 until dim) s += v[x] * cen[x]
                    if (s > mNota) { mNota = s; melhor = c }
                }
                grupo[i] = melhor
            }
            for (c in centros.indices) {
                val soma = FloatArray(dim)
                var n = 0
                for (i in vets.indices) if (grupo[i] == c) { n++; for (x in 0 until dim) soma[x] += vets[i][x] }
                if (n > 0) {
                    var norma = 0f
                    for (x in 0 until dim) norma += soma[x] * soma[x]
                    val inv = 1f / kotlin.math.sqrt(norma.coerceAtLeast(1e-9f))
                    centros[c] = FloatArray(dim) { soma[it] * inv }
                }
            }
        }
        return centros.indices.map { c ->
            val membros = vets.indices.filter { grupo[it] == c }
            val centrais = membros.sortedByDescending { i -> var s = 0f; for (x in 0 until dim) s += vets[i][x] * centros[c][x]; s }
                .take(exemplosPorTema).map { todos[it] }
            Tema(membros.size, centrais)
        }.filter { it.tamanho > 0 }.sortedByDescending { it.tamanho }
    }

    @Synchronized
    fun apagar(cat: String, doc: String?) {
        if (doc == null) {
            pasta(cat).deleteRecursively()
            cache.remove(cat)
        } else {
            arquivo(cat, doc).delete()
            cache[cat]?.remove(doc)
        }
    }

    fun contar(cat: String): Int = docs(cat).values.sumOf { it.n }
}
