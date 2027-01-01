import `in`.algoveda.core.*

/** The layouts and oddities found in the computer's own files. Fails loudly on the first that is read wrongly. */
fun readers() {
    fun table(text: String) = Csv.table(text.split(Regex("\r\n|\r|\n")).asSequence())
    // old layout, two-figure year, every line ended twice, a series that is left out
    val old = Files.bhavFile(table("SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN\r\r\nGOLD,GB,1,1,1,1,1,1,1,1,01-Jan-20,1,X\r\r\nM&M,EQ,32.85,33.85,31.85,33.45,33.8,32.3,187303,6187285.7,13-Jul-20,1382,Y\r\r\n"))
    check(old.size == 1) { "old layout gave ${old.size} rows" }
    val a = old[0]
    check(a.s == "M&M" && a.series == "EQ" && a.o == 32.85 && a.h == 33.85 && a.l == 31.85 && a.c == 33.45 && a.last == 33.8 && a.prev == 32.3) { "old prices" }
    check(a.qty == 187303.0 && a.value == 6187285.7 && a.n == 1382.0 && a.day == isoDay("2020-07-13")) { "old counts or date ${a.day}" }
    check(Files.day("01-APR-2019") == isoDay("2019-04-01")) { "capital month" }
    check(Files.day("2026-12-31") == isoDay("2026-12-31")) { "new date" }
    val new = Files.bhavFile(table("TradDt,TckrSymb,SctySrs,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd\n2025-01-02,PNB,EQ,1,2,0.5,1.5,1.4,1.1,10,15.5,3\n")).single()
    check(new.s == "PNB" && new.day == isoDay("2025-01-02") && new.h == 2.0 && new.n == 3.0 && new.prev == 1.1 && new.value == 15.5) { "new layout" }
    val quoted = table("symbol,at,desc,text\nAAA,05-Jan-2026 18:30:01,\"Updates, other\",\"said \"\"new\norder\"\"\"\n").single()
    check(quoted["desc"] == "Updates, other" && quoted["text"] == "said \"new\norder\"") { "quoted fields: $quoted" }
    check(filedAt("05-Jan-2026 18:30:01") == java.time.LocalDateTime.of(2026, 1, 5, 18, 30, 1).toEpochSecond(java.time.ZoneOffset.UTC) && filedAt("") == null && filedAt("soon") == null) { "filing times" }
    println("readers: every layout read as expected")
}
