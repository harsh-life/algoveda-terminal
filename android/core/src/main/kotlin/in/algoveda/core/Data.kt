package `in`.algoveda.core

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale

/** One share's trading day, as the exchange publishes it. `day` counts days since 1970. */
class Bar(val s: String, val series: String, val day: Int, val o: Double, val h: Double, val l: Double, val c: Double, val prev: Double,
          val last: Double, val n: Double, val qty: Double, val value: Double)

/** A company's filing: when it was made (in seconds, as the exchange's clock reads) and what sort of news it is. */
class Filing(val symbol: String, val at: Long?, val kind: String)

class Deal(val symbol: String, val day: Int, val side: String, val qty: Double, val price: Double)

/** A world market's closes in file order. */
class Series(val days: IntArray, val close: DoubleArray)

/** Rows of a comma separated file, with quoted fields. The first row is the header. */
object Csv {
    fun rows(lines: Sequence<String>): Sequence<List<String>> = sequence {
        val field = StringBuilder()
        var row = ArrayList<String>()
        var quoted = false
        for (line in lines) {
            var i = 0
            while (i < line.length) {
                val ch = line[i]
                if (quoted) {
                    if (ch != '"') field.append(ch)
                    else if (i + 1 < line.length && line[i + 1] == '"') { field.append('"'); i++ }
                    else quoted = false
                } else when (ch) {
                    '"' -> quoted = true
                    ',' -> { row.add(field.toString()); field.setLength(0) }
                    '\r' -> {}
                    else -> field.append(ch)
                }
                i++
            }
            if (quoted) field.append('\n')
            else {
                row.add(field.toString()); field.setLength(0)
                // empty lines are left out, as pandas does: one of the exchange's files ends every line twice
                if (row.size > 1 || row[0].isNotEmpty()) yield(row)
                row = ArrayList()
            }
        }
    }

    /** Each row by its column names. */
    fun table(lines: Sequence<String>): Sequence<Map<String, String>> = sequence {
        var names: List<String>? = null
        for (row in rows(lines)) {
            val head = names
            if (head == null) names = row.map { it.removePrefix("\uFEFF").trim() }
            else yield(head.indices.associate { head[it] to (row.getOrNull(it) ?: "") })
        }
    }
}

/** Delivery per cent by share and day. Where a file has two figures for one, the first counts, as in the Python. */
fun deliveryBy(rows: Sequence<Triple<String, Int, Double>>): Map<Pair<String, Int>, Double> =
    HashMap<Pair<String, Int>, Double>().apply { for ((symbol, day, per) in rows) putIfAbsent(cleanSymbol(symbol) to day, per) }

fun cleanSymbol(s: String) = s.replace(Regex("[^A-Za-z0-9]"), "_")

fun isoDay(text: String) = LocalDate.parse(text.substring(0, 10)).toEpochDay().toInt()

private val FILED: DateTimeFormatter = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern("d-MMM-yyyy HH:mm:ss").toFormatter(Locale.ENGLISH)

fun filedAt(text: String): Long? = try { LocalDateTime.parse(text.trim(), FILED).toEpochSecond(ZoneOffset.UTC) } catch (e: Exception) { null }
