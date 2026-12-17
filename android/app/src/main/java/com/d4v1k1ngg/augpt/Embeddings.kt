package com.d4v1k1ngg.augpt

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.File
import java.nio.LongBuffer
import kotlin.math.sqrt

/**
 * EmbeddingGemma 300M (ONNX q4) — o mesmo embedding que escolhe os trechos das páginas no AuGPT desktop
 * (src/agent/embed-paginas.js: com ele o trecho certo ficou entre os 5 primeiros em 29 de 31 perguntas; com
 * palavras exatas, 19). O texto chega já tokenizado pelo JavaScript (@huggingface/tokenizers).
 */
class Embeddings(private val pasta: File) {
    private val env = OrtEnvironment.getEnvironment()
    private var sessao: OrtSession? = null
    private var saida = "sentence_embedding"

    val carregado get() = sessao != null

    fun carregar(threads: Int) {
        if (carregado) return
        val opc = OrtSession.SessionOptions().apply {
            setIntraOpNumThreads(threads)
            setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT)
        }
        val s = env.createSession(File(pasta, "onnx/model_q4.onnx").path, opc)
        // a saída com o vetor da frase inteira (o export do onnx-community chama de sentence_embedding)
        saida = s.outputNames.firstOrNull { it.contains("sentence") } ?: s.outputNames.last()
        sessao = s
    }

    fun liberar() {
        try { sessao?.close() } catch (_: Throwable) {}
        sessao = null
    }

    /** Vetores normalizados de um lote de textos já tokenizados (com padding feito aqui). */
    fun vetores(lote: List<LongArray>, maximo: Int = 256): List<FloatArray> {
        val s = sessao ?: error("embedding não carregado")
        val ids = lote.map { if (it.size > maximo) it.copyOf(maximo) else it }
        val n = ids.size
        val comp = ids.maxOf { it.size }
        val entrada = LongArray(n * comp)
        val mascara = LongArray(n * comp)
        ids.forEachIndexed { i, a ->
            for (j in a.indices) { entrada[i * comp + j] = a[j]; mascara[i * comp + j] = 1 }
        }
        val forma = longArrayOf(n.toLong(), comp.toLong())
        OnnxTensor.createTensor(env, LongBuffer.wrap(entrada), forma).use { tIds ->
            OnnxTensor.createTensor(env, LongBuffer.wrap(mascara), forma).use { tMasc ->
                val entradas = HashMap<String, OnnxTensor>()
                for (nome in s.inputNames) {
                    when {
                        nome.contains("mask") -> entradas[nome] = tMasc
                        nome.contains("ids") -> entradas[nome] = tIds
                    }
                }
                s.run(entradas).use { r ->
                    val t = r.get(saida).get() as OnnxTensor
                    val fb = t.floatBuffer
                    val dim = fb.remaining() / n
                    return List(n) { i ->
                        val v = FloatArray(dim) { fb.get(i * dim + it) }
                        var norma = 0.0
                        for (x in v) norma += x * x
                        val inv = (1.0 / sqrt(norma.coerceAtLeast(1e-12))).toFloat()
                        for (k in v.indices) v[k] *= inv
                        v
                    }
                }
            }
        }
    }

    /** Semelhança (cosseno) da consulta com cada texto, em lotes de 8. */
    fun pontuar(consulta: LongArray, textos: List<LongArray>): FloatArray {
        val q = vetores(listOf(consulta))[0]
        val notas = FloatArray(textos.size)
        // lotes de tamanhos parecidos gastam menos com padding
        val ordem = textos.indices.sortedBy { textos[it].size }
        for (bloco in ordem.chunked(8)) {
            val vs = vetores(bloco.map { textos[it] })
            bloco.forEachIndexed { k, idx ->
                var d = 0f
                val v = vs[k]
                for (j in v.indices) d += v[j] * q[j]
                notas[idx] = d
            }
        }
        return notas
    }
}
