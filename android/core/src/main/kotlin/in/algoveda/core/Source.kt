package `in`.algoveda.core

/** Where the panel takes prices from: a few shares at a time, so that years of them need not be in memory at once. */
interface Source {
    /** Every trading day held, oldest first. */
    fun calendar(): IntArray

    /** Every traded share (by cleaned symbol) and about how many days of it are held. */
    fun shares(): Map<String, Int>

    /** The days of these shares, in the order the exchange's files give them within a day. */
    fun bars(names: Set<String>): List<Bar>

    /** Delivery per cent of these shares. */
    fun delivery(names: Set<String>): Map<Pair<String, Int>, Double>
}

fun traded(series: String) = series == "EQ" || series == "BE" || series == "BZ"

/** Everything already in memory: for tests and small jobs. */
class Held(bars: List<Bar>, private val delivery: Map<Pair<String, Int>, Double>) : Source {
    private val bars = bars.filter { traded(it.series) }
    override fun calendar() = bars.asSequence().map { it.day }.distinct().toList().toIntArray().also { it.sort() }
    override fun shares() = bars.groupingBy { cleanSymbol(it.s) }.eachCount()
    override fun bars(names: Set<String>) = bars.filter { cleanSymbol(it.s) in names }
    override fun delivery(names: Set<String>) = delivery.filterKeys { it.first in names }
}
