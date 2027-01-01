package `in`.algoveda.core

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.IOException
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream
import kotlin.math.roundToLong

/**
 * The phone's own price history: one small packed file a trading day, in place of the exchange's CSV files.
 * root/prices/DAY and root/delivery/DAY, DAY counting days since 1970. Every figure reads back exactly as it was written.
 */
class Store(root: File) : Source {
    private val prices = File(root, "prices")
    private val deliveries = File(root, "delivery")
    private val cleaned = HashMap<String, String>()
    private fun clean(s: String) = cleaned.getOrPut(s) { cleanSymbol(s) }

    private fun days(folder: File) = (folder.list() ?: emptyArray()).mapNotNull { it.toIntOrNull() }.toIntArray().also { it.sort() }

    /** Written beside and then renamed, so that a phone switched off half way leaves the old file, not half a file. */
    private fun write(folder: File, day: Int, bytes: ByteArray) {
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("cannot make $folder")
        val part = File(folder, "$day.part")
        GZIPOutputStream(part.outputStream()).use { it.write(bytes) }
        val file = File(folder, day.toString())
        if (!part.renameTo(file) && !(file.delete() && part.renameTo(file))) throw IOException("cannot write $file")
    }

    private fun open(folder: File, day: Int) = DataInputStream(GZIPInputStream(File(folder, day.toString()).inputStream(), 1 shl 14).buffered(1 shl 14))

    /** One day's prices, replacing whatever was held for that day. */
    fun putDay(day: Int, bars: List<Bar>) {
        val bytes = ByteArrayOutputStream(1 shl 17)
        DataOutputStream(bytes).use { out ->
            val own = bars.filter { traded(it.series) }
            out.writeInt(own.size)
            for (b in own) {
                out.writeUTF(b.s)
                out.writeByte(SERIES.indexOf(b.series))
                val prev = paise(b.prev)
                put(out, b.prev, 100, 0)
                for (price in doubleArrayOf(b.o, b.h, b.l, b.c, b.last)) put(out, price, 100, prev) // close to yesterday's: short to write
                put(out, b.n, 1, 0); put(out, b.qty, 1, 0); put(out, b.value, 100, 0)
            }
        }
        write(prices, day, bytes.toByteArray())
    }

    private inline fun readDay(day: Int, use: (symbol: String, series: String, figures: () -> DoubleArray) -> Unit) = open(prices, day).use { input ->
        val x = DoubleArray(9)
        repeat(input.readInt()) {
            val symbol = input.readUTF()
            val series = SERIES[input.readByte().toInt()]
            x[0] = get(input, 100, 0)
            val prev = paise(x[0])
            for (i in 1..5) x[i] = get(input, 100, prev)
            x[6] = get(input, 1, 0); x[7] = get(input, 1, 0); x[8] = get(input, 100, 0)
            use(symbol, series) { x }
        }
    }

    override fun calendar() = days(prices)

    override fun shares(): Map<String, Int> {
        val count = HashMap<String, Int>()
        for (day in calendar()) readDay(day) { symbol, _, _ -> count.merge(clean(symbol), 1, Int::plus) }
        return count
    }

    override fun bars(names: Set<String>): List<Bar> {
        val out = ArrayList<Bar>()
        val kept = HashMap<String, String>() // one copy of each symbol's text
        for (day in calendar()) readDay(day) { symbol, series, figures ->
            if (clean(symbol) in names) {
                val x = figures()
                out.add(Bar(kept.getOrPut(symbol) { symbol }, series, day, x[1], x[2], x[3], x[4], x[0], x[5], x[6], x[7], x[8]))
            }
        }
        return out
    }

    /** Delivery figures of any number of days at once. Where a share has two for a day, the first counts. */
    fun putDelivery(rows: Sequence<Triple<String, Int, Double>>) {
        val days = HashMap<Int, Pair<ByteArrayOutputStream, DataOutputStream>>()
        for ((symbol, day, per) in rows) {
            val out = days.getOrPut(day) { ByteArrayOutputStream().let { it to DataOutputStream(it) } }.second
            out.writeBoolean(true)
            out.writeUTF(symbol)
            put(out, per, 100, 0)
        }
        for ((day, held) in days) {
            held.second.writeBoolean(false)
            write(deliveries, day, held.first.toByteArray())
        }
    }

    override fun delivery(names: Set<String>): Map<Pair<String, Int>, Double> {
        val out = HashMap<Pair<String, Int>, Double>()
        for (day in days(deliveries)) open(deliveries, day).use { input ->
            while (input.readBoolean()) {
                val symbol = clean(input.readUTF())
                val per = get(input, 100, 0)
                if (symbol in names) out.putIfAbsent(symbol to day, per)
            }
        }
        return out
    }

    /** Takes in every cm*bhav.csv in a folder, one day at a time. */
    fun takeBhav(folder: File) {
        val dated = sortedMapOf<Int, MutableList<File>>()
        for (f in Files.bhavFiles(folder)) {
            val day = Files.read(f) { rows -> Files.bhavFile(rows.filter { traded(it["SERIES"] ?: it["SctySrs"] ?: "") }.take(1)).firstOrNull()?.day }
            if (day != null) dated.getOrPut(day) { mutableListOf() }.add(f)
        }
        for ((day, files) in dated) putDay(day, files.flatMap { Files.read(it, Files::bhavFile) })
    }

    private companion object {
        val SERIES = listOf("EQ", "BE", "BZ")

        fun paise(v: Double) = if (v.isFinite() && kotlin.math.abs(v) < 1e15) (v * 100).roundToLong() else 0L

        /** Most figures are a whole number of paise (or shares): written in as few bytes as that needs. Any other, in full. */
        fun put(out: DataOutputStream, v: Double, scale: Int, base: Long) {
            val units = if (v.isFinite() && kotlin.math.abs(v) < 1e15) (v * scale).roundToLong() else 0L
            if ((units.toDouble() / scale).toRawBits() != v.toRawBits()) { out.writeByte(1); out.writeDouble(v); return }
            val gap = units - base
            var z = (gap shl 1) xor (gap shr 63) // small either side of zero
            var first = ((z and 0x3f).toInt() shl 1)
            z = z ushr 6
            while (true) {
                if (z == 0L) { out.writeByte(first); return }
                out.writeByte(first or 0x80)
                first = (z and 0x7f).toInt()
                z = z ushr 7
            }
        }

        fun get(input: DataInputStream, scale: Int, base: Long): Double {
            val start = input.readByte().toInt() and 0xff
            if (start == 1) return input.readDouble()
            var z = ((start shr 1) and 0x3f).toLong()
            var byte = start
            var shift = 6
            while (byte and 0x80 != 0) {
                byte = input.readByte().toInt() and 0xff
                z = z or ((byte and 0x7f).toLong() shl shift)
                shift += 7
            }
            val gap = (z ushr 1) xor -(z and 1)
            return (gap + base).toDouble() / scale
        }
    }
}
