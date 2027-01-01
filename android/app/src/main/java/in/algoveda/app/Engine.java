package in.algoveda.app;

import android.content.Context;
import android.system.Os;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * A small Linux inside the app, so that the computer's own scripts run on the phone unchanged. PRoot (GPL-2, from
 * Termux) lets an ordinary app use it without root; it and its two libraries are the app's native libraries.
 */
final class Engine {
    static File root(Context c) {
        return new File(c.getFilesDir(), "linux");
    }

    /** Unpacks the system from a tar.gz, with the phone's own tar. */
    static void install(Context c, File archive) throws Exception {
        File root = root(c);
        if (!root.isDirectory() && !root.mkdirs()) throw new Exception("no room for " + root);
        Process p = new ProcessBuilder("/system/bin/tar", "-xzf", archive.getPath(), "-C", root.getPath()).redirectErrorStream(true).start();
        StringBuilder said = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) if (said.length() < 600) said.append(line).append('\n');
        }
        if (p.waitFor() != 0) throw new Exception("unpacking failed: " + said);
    }

    /** Starts a command inside the system; what it says comes out of the returned process. */
    static Process start(Context c, String command) throws Exception {
        String libs = c.getApplicationInfo().nativeLibraryDir;
        // Android only unpacks libraries whose names end in .so, and PRoot looks for libtalloc.so.2
        File links = new File(c.getFilesDir(), "proot-libs");
        links.mkdirs();
        File talloc = new File(links, "libtalloc.so.2");
        talloc.delete();
        Os.symlink(libs + "/libtalloc.so", talloc.getPath());
        List<String> args = new ArrayList<>(Arrays.asList(libs + "/libproot.so", "--kill-on-exit", "--link2symlink", "-0",
                "-r", root(c).getPath(), "-b", "/dev", "-b", "/proc", "-b", "/sys", "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root", "PATH=/usr/local/bin:/usr/bin:/bin", "TMPDIR=/tmp", "TZ=Asia/Kolkata", "LANG=C.UTF-8",
                "/bin/sh", "-c", command));
        ProcessBuilder b = new ProcessBuilder(args).redirectErrorStream(true);
        b.environment().put("PROOT_LOADER", libs + "/libproot-loader.so");
        b.environment().put("PROOT_TMP_DIR", c.getCacheDir().getPath());
        b.environment().put("LD_LIBRARY_PATH", links.getPath() + ":" + libs);
        return b.start();
    }
}
