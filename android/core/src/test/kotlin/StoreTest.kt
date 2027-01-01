import `in`.algoveda.core.*
import java.io.File

/** What goes into the store comes out again, to the last bit: ordinary prices and figures no price should have. */
fun stores() {
    val folder = java.nio.file.Files.createTempDirectory("store").toFile()
    try {
        val odd = doubleArrayOf(0.0, -0.0, 0.05, 0.1, 99.99, 1234.567, 1.0 / 3, -2.5, 1e11 + 0.5, 1e18, Double.NaN, Double.POSITIVE_INFINITY, 163999.95, 7.0)
        fun at(i: Int) = odd[i % odd.size]
        val bars = List(odd.size) { i -> Bar("S&$i-X", listOf("EQ", "BE", "BZ")[i % 3], 100, at(i), at(i + 1), at(i + 2), at(i + 3), at(i + 4), at(i + 5), at(i + 6), at(i + 7), at(i + 8)) }
        val store = Store(folder)
        store.putDay(100, bars + Bar("BOND", "GB", 100, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0))
        store.putDay(99, emptyList())
        val back = store.bars(store.shares().keys)
        check(store.calendar().contentEquals(intArrayOf(99, 100))) { "days ${store.calendar().toList()}" }
        check(back.size == bars.size) { "${back.size} rows back of ${bars.size}" }
        for ((a, b) in bars.zip(back)) {
            fun all(x: Bar) = listOf(x.o, x.h, x.l, x.c, x.prev, x.last, x.n, x.qty, x.value).map { it.toRawBits() }
            check(a.s == b.s && a.series == b.series && a.day == b.day && all(a) == all(b)) { "${a.s} came back different" }
        }
        store.putDay(100, bars.take(2)) // a day taken in again replaces the old one
        check(store.bars(store.shares().keys).size == 2) { "the day was not replaced" }
        store.putDelivery(sequenceOf(Triple("M&M", 100, 41.25), Triple("M-M", 100, 9.0), Triple("TCS", 99, Double.NaN)))
        val per = store.delivery(setOf("M_M", "TCS"))
        check(per[("M_M" to 100)] == 41.25 && per[("TCS" to 99)]!!.isNaN() && per.size == 2) { "delivery $per" }
        check(File(folder, "prices").list()!!.none { it.endsWith(".part") }) { "a half-written file was left" }
        println("store: reads back exactly")
    } finally {
        folder.deleteRecursively()
    }
}
