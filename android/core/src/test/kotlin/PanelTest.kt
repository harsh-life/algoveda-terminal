import `in`.algoveda.core.*
import java.io.File
import java.util.zip.GZIPInputStream
import kotlin.math.abs
import kotlin.system.exitProcess

/** Compares the Kotlin panel with what Python made of the same made-up files. */
fun compare(folder: File): List<String> {
    fun table(name: String) = GZIPInputStream(File(folder, "$name.csv.gz").inputStream()).bufferedReader().use { Csv.table(it.lineSequence()).toList() }
    val bars = table("bars").map {
        fun d(k: String) = it.getValue(k).toDouble()
        Bar(it.getValue("s"), it.getValue("series"), isoDay(it.getValue("t")), d("o"), d("h"), d("l"), d("c"), d("prev"), d("last"), d("n"), d("qty"), d("value"))
    }
    val delivery = deliveryBy(table("delivery").asSequence().map { Triple(it.getValue("symbol"), isoDay(it.getValue("t")), it.getValue("deliv").toDouble()) })
    val filings = table("announcements").map { Filing(it.getValue("symbol"), filedAt(it.getValue("at")), Panel.kind(it.getValue("desc"), it.getValue("text"))) }
    val deals = table("bulk_deals").map { Deal(it.getValue("symbol"), isoDay(it.getValue("day")), it.getValue("side"), it.getValue("qty").toDouble(), it.getValue("price").toDouble()) }
    val world = folder.listFiles()!!.filter { it.name.startsWith("world_") }.associate { f ->
        val name = f.name.removePrefix("world_").removeSuffix(".csv.gz")
        val rows = table("world_$name")
        name to Series(IntArray(rows.size) { isoDay(rows[it].getValue("t")) }, DoubleArray(rows.size) { rows[it].getValue("c").toDouble() })
    }

    val wrong = ArrayList<String>()
    for (label in listOf("panel", "panel_today")) {
        val want = table(label)
        val today = if (label == "panel_today") want.maxOf { isoDay(it.getValue("n_t")) } else null
        // twice: all at once from memory, and a few shares at a time from the phone's own store
        val whole = Panel.make(bars, delivery, filings, deals, world, today)
        val rows = ArrayList<Row>()
        val got = Inputs(Panel.stream(store(bars, table("delivery")), filings, deals, world, today, atATime = 500) { rows.add(it) }, rows)
        val differ = if (whole.names != got.names || whole.rows.size != got.rows.size) 1 else whole.rows.zip(got.rows).count { (a, b) ->
            a.s != b.s || a.day != b.day || a.next != b.next || !a.x.contentEquals(b.x) || a.y.toRawBits() != b.y.toRawBits()
        }
        if (differ > 0) wrong.add("$label: the store's rows differ from memory's ($differ)")
        val names = want.first().keys.toList().let { it.subList(3, it.size - 1) }
        if (names != got.names) wrong.add("$label: inputs differ\n  python $names\n  kotlin ${got.names}")
        else if (want.size != got.rows.size) wrong.add("$label: ${want.size} rows in Python, ${got.rows.size} in Kotlin")
        else {
            val bad = HashMap<String, Int>()
            for ((w, g) in want.zip(got.rows)) {
                if (w.getValue("s") != g.s || isoDay(w.getValue("t")) != g.day || isoDay(w.getValue("n_t")) != g.next) { wrong.add("$label: row ${w["s"]} ${w["t"]} is ${g.s} ${g.day}"); break }
                for ((i, name) in (names + "y").withIndex()) {
                    val a = w.getValue(name).let { if (it.isEmpty()) Double.NaN else it.toDouble() }
                    val b = if (i < names.size) g.x[i] else g.y
                    val same = (a.isNaN() && b.isNaN()) || a == b || abs(a - b) <= 1e-9 * maxOf(1.0, abs(a))
                    if (!same) { if (bad.merge(name, 1, Int::plus) == 1) wrong.add("$label: $name for ${g.s} on ${w["t"]}: python $a, kotlin $b") }
                }
            }
            if (bad.isNotEmpty()) wrong.add("$label: differing values by input $bad")
            else println("$label: ${want.size} rows x ${names.size + 1} figures match Python")
        }
    }
    return wrong
}

/** The made-up prices written into a store and left there to be read back. */
private fun store(bars: List<Bar>, delivery: List<Map<String, String>>): Store {
    val folder = java.nio.file.Files.createTempDirectory("store").toFile().apply { deleteOnExit() }
    return Store(folder).apply {
        for ((day, own) in bars.groupBy { it.day }) putDay(day, own)
        putDelivery(delivery.asSequence().map { Triple(it.getValue("symbol"), isoDay(it.getValue("t")), it.getValue("deliv").toDouble()) })
    }
}

fun main(args: Array<String>) {
    readers()
    stores()
    val wrong = compare(File(args.getOrElse(0) { "src/test/resources/panel" }))
    wrong.forEach(::println)
    if (wrong.isNotEmpty()) exitProcess(1)
}
