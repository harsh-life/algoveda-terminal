package `in`.algoveda.core

/*
 * pandas' rolling windows, as quant/intraday.py uses them: the window is the last `n` rows, values that are not
 * numbers are left out, and there is no answer until `least` of them are there.
 */
object Roll {
    private inline fun window(x: DoubleArray, n: Int, least: Int, how: (DoubleArray, Int) -> Double): DoubleArray {
        val held = DoubleArray(n)
        return DoubleArray(x.size) { i ->
            var k = 0
            for (j in maxOf(0, i - n + 1)..i) if (x[j].isFinite()) held[k++] = x[j]
            if (k >= least && k > 0) how(held, k) else Double.NaN
        }
    }

    fun sum(x: DoubleArray, n: Int, least: Int) = window(x, n, least) { a, k -> var s = 0.0; for (i in 0 until k) s += a[i]; s }

    fun mean(x: DoubleArray, n: Int, least: Int) = window(x, n, least) { a, k -> var s = 0.0; for (i in 0 until k) s += a[i]; s / k }

    fun max(x: DoubleArray, n: Int, least: Int) = window(x, n, least) { a, k -> var m = a[0]; for (i in 1 until k) if (a[i] > m) m = a[i]; m }

    fun std(x: DoubleArray, n: Int, least: Int) = window(x, n, least) { a, k ->
        var s = 0.0
        for (i in 0 until k) s += a[i]
        val mean = s / k
        var q = 0.0
        for (i in 0 until k) q += (a[i] - mean) * (a[i] - mean)
        if (k > 1) Math.sqrt(q / (k - 1)) else Double.NaN
    }

    fun median(x: DoubleArray, n: Int, least: Int) = window(x, n, least) { a, k -> middle(a, k) }

    /** The median of the first `k` values, which are put in order in place. */
    fun middle(a: DoubleArray, k: Int): Double {
        java.util.Arrays.sort(a, 0, k)
        return if (k % 2 == 1) a[k / 2] else (a[k / 2 - 1] + a[k / 2]) / 2
    }
}
