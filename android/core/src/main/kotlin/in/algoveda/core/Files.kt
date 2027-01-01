package `in`.algoveda.core

import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatterBuilder
import java.util.Locale
import java.util.zip.GZIPInputStream

/** Reads the files the computer keeps, as quant/short_open.py and quant/intraday.py do. */
object Files {
    fun <T> read(file: File, use: (Sequence<Map<String, String>>) -> T): T {
        val raw = file.inputStream()
        val stream = if (file.name.endsWith(".gz")) GZIPInputStream(raw, 1 shl 16) else raw
        return stream.bufferedReader().use { use(Csv.table(it.lineSequence())) }
    }

    private fun number(text: String?) = text?.trim()?.toDoubleOrNull() ?: Double.NaN

    private fun formatter(pattern: String) = DateTimeFormatterBuilder().parseCaseInsensitive().appendPattern(pattern).toFormatter(Locale.ENGLISH)
    private val long = formatter("d-MMM-yyyy")
    private val short = formatter("d-MMM-yy") // a few old files write the year with two figures

    /** The exchange's two ways of writing a date. */
    fun day(text: String): Int {
        val t = text.trim()
        val date = if (t.length >= 10 && t[4] == '-') LocalDate.parse(t.substring(0, 10))
        else LocalDate.parse(t, if (t.length - t.lastIndexOf('-') == 5) long else short)
        return date.toEpochDay().toInt()
    }

    /** One day's bhavcopy, old or new layout. The whole file has one date: that of its first share. */
    fun bhavFile(rows: Sequence<Map<String, String>>): List<Bar> {
        val out = ArrayList<Bar>()
        var day: Int? = null
        var new = false
        for (r in rows) {
            if (out.isEmpty()) new = "TckrSymb" in r
            val series = r.getValue(if (new) "SctySrs" else "SERIES")
            if (series != "EQ" && series != "BE" && series != "BZ") continue
            val on = day ?: day(r.getValue(if (new) "TradDt" else "TIMESTAMP")).also { day = it }
            fun n(old: String, now: String) = number(r[if (new) now else old])
            out.add(Bar(r.getValue(if (new) "TckrSymb" else "SYMBOL").intern(), series.intern(), on, n("OPEN", "OpnPric"), n("HIGH", "HghPric"),
                n("LOW", "LwPric"), n("CLOSE", "ClsPric"), n("PREVCLOSE", "PrvsClsgPric"), n("LAST", "LastPric"),
                n("TOTALTRADES", "TtlNbOfTxsExctd"), n("TOTTRDQTY", "TtlTradgVol"), n("TOTTRDVAL", "TtlTrfVal")))
        }
        return out
    }

    /** Every cm*bhav.csv in the folder. */
    fun bhav(folder: File): List<Bar> = bhavFiles(folder).flatMap { f -> read(f, ::bhavFile) }

    fun bhavFiles(folder: File) = (folder.listFiles() ?: emptyArray()).filter { it.name.startsWith("cm") && it.name.endsWith("bhav.csv") }.sortedBy { it.name.lowercase() }

    fun delivery(file: File) = read(file) { rows -> deliveryBy(deliveryRows(rows)) }

    fun deliveryRows(rows: Sequence<Map<String, String>>) = rows.map { Triple(it.getValue("symbol"), isoDay(it.getValue("t")), number(it["deliv"])) }

    fun filings(file: File) = read(file) { rows ->
        val names = HashMap<String, String>()
        rows.map { val s = it.getValue("symbol"); Filing(names.getOrPut(s) { s }, filedAt(it.getValue("at")), Panel.kind(it["desc"] ?: "", it["text"] ?: "")) }.toList()
    }

    fun deals(file: File) = read(file) { rows ->
        rows.map { Deal(it.getValue("symbol"), isoDay(it.getValue("day")), it.getValue("side"), number(it["qty"]), number(it["price"])) }.toList()
    }

    /** The world markets that are there: data_global/NAME.csv with columns t and c. */
    fun world(folder: File): Map<String, Series> = (folder.listFiles() ?: emptyArray()).filter { it.name.endsWith(".csv") || it.name.endsWith(".csv.gz") }.associate { f ->
        val rows = read(f) { it.toList() }
        f.name.substringBefore('.') to Series(IntArray(rows.size) { isoDay(rows[it].getValue("t")) }, DoubleArray(rows.size) { number(rows[it]["c"]) })
    }
}
