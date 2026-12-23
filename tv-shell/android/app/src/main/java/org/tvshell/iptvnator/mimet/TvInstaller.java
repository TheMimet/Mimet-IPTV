package org.tvshell.iptvnator.mimet;

import com.jcraft.jsch.ChannelExec;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.KeyPair;
import com.jcraft.jsch.Session;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.function.IntConsumer;

/**
 * Mimet: puts an .ipk on an LG TV in Developer Mode, the same steps as LG's
 * own `ares-install`: SSH with the key the TV hands out, copy the file, ask
 * the TV's install service. Plain Java, tested against a local SSH server.
 */
final class TvInstaller implements Closeable {
    static final int SSH_PORT = 9922;
    static final int KEY_PORT = 9991;
    private static final String USER = "prisoner";
    private static final String FOLDER = "/media/developer/temp";
    private static final int CONNECT_MS = 10_000;
    private static final long INSTALL_MS = 4 * 60_000L;

    /** Why it did not work, as a word the page has a sentence for. */
    static final class Failure extends IOException {
        final String reason;
        final String detail;

        Failure(String reason, String detail, Throwable cause) {
            super(reason + (detail.isEmpty() ? "" : ": " + detail), cause);
            this.reason = reason;
            this.detail = detail;
        }
    }

    private final Session session;

    /** The TV's key, locked with the passphrase its Developer Mode app shows. "Key Server" must be on. */
    static byte[] fetchKey(String host, int port) throws Failure {
        try {
            HttpURLConnection http = (HttpURLConnection) new URL("http", host, port, "/webos_rsa").openConnection();
            http.setConnectTimeout(CONNECT_MS);
            http.setReadTimeout(CONNECT_MS);
            try (InputStream in = http.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[4096];
                for (int count; (count = in.read(buffer)) > 0 && out.size() < 64 * 1024; ) out.write(buffer, 0, count);
                return out.toByteArray();
            } finally {
                http.disconnect();
            }
        } catch (IOException e) {
            throw new Failure("key-server", "", e);
        }
    }

    static void checkPassphrase(byte[] key, String passphrase) throws Failure {
        KeyPair pair = null;
        try {
            pair = KeyPair.load(new JSch(), key, null);
            if (pair.isEncrypted() && !pair.decrypt(passphrase)) throw new Failure("passphrase", "", null);
        } catch (JSchException e) {
            throw new Failure("key-server", "", e);
        } finally {
            if (pair != null) pair.dispose();
        }
    }

    TvInstaller(String host, int port, byte[] key, String passphrase) throws Failure {
        try {
            JSch ssh = new JSch();
            ssh.addIdentity("tv", key, null, passphrase.getBytes(StandardCharsets.UTF_8));
            session = ssh.getSession(USER, host, port);
            // The TV makes its own key at every Developer Mode setup, so there is nothing to
            // compare it with; it only ever gets the published package.
            session.setConfig("StrictHostKeyChecking", "no");
            session.setConfig("PreferredAuthentications", "publickey");
            // TVs from 2016 to 2020 only know these; new ones are tried first.
            allow("server_host_key", "ssh-rsa");
            allow("PubkeyAcceptedAlgorithms", "ssh-rsa");
            allow("kex", "diffie-hellman-group14-sha1,diffie-hellman-group1-sha1");
            allow("cipher.c2s", "aes128-cbc,aes256-cbc");
            allow("cipher.s2c", "aes128-cbc,aes256-cbc");
            allow("mac.c2s", "hmac-sha1");
            allow("mac.s2c", "hmac-sha1");
            session.setServerAliveInterval(15_000);
            session.connect(CONNECT_MS);
        } catch (JSchException e) {
            String text = String.valueOf(e.getMessage()).toLowerCase(Locale.ROOT);
            throw new Failure(text.contains("auth") || text.contains("userauth") ? "pair-again" : "no-tv", "", e);
        }
    }

    private void allow(String kind, String older) {
        String known = JSch.getConfig(kind);
        StringBuilder all = new StringBuilder(known == null ? "" : known);
        for (String name : older.split(","))
            if (!("," + all + ",").contains("," + name + ",")) all.append(all.length() == 0 ? "" : ",").append(name);
        session.setConfig(kind, all.toString());
    }

    /** Copies the package, checks it arrived whole and has the TV install it. */
    void install(File ipk, IntConsumer percent) throws Failure {
        String name = ipk.getName();
        if (!TvInstallRules.isSafeFileName(name)) throw new Failure("install", name, null);
        String target = FOLDER + "/" + name;
        run("/bin/mkdir -p " + FOLDER, null, null);
        try {
            String sent = copy(ipk, target, percent);
            // Not every TV has every sum tool: only a sum that differs is a failure.
            String arrived = run("/usr/bin/md5sum " + target, null, null).trim().split("\\s+")[0];
            if (arrived.matches("[0-9a-f]{32}") && !arrived.equals(sent)) throw new Failure("copy", "", null);
            askInstall(target);
        } finally {
            try {
                run("/bin/rm -f " + target, null, null);
            } catch (Failure e) {
                // The TV empties this folder itself in the end.
            }
        }
    }

    private String copy(File ipk, String target, IntConsumer percent) throws Failure {
        try {
            MessageDigest md5 = MessageDigest.getInstance("MD5");
            try (InputStream in = new DigestInputStream(new FileInputStream(ipk), md5)) {
                run("/bin/cat > " + target + " && /bin/ls " + target, in,
                    sent -> percent.accept((int) (sent * 100L / Math.max(1, ipk.length() / 1024))));
            }
            StringBuilder hex = new StringBuilder();
            for (byte value : md5.digest()) hex.append(String.format(Locale.ROOT, "%02x", value));
            return hex.toString();
        } catch (Failure e) {
            throw e;
        } catch (IOException | NoSuchAlgorithmException e) {
            throw new Failure("copy", "", e);
        }
    }

    /** One command; its output. `sent` counts the kilobytes of the input. */
    private String run(String command, InputStream input, IntConsumer sent) throws Failure {
        ChannelExec channel = null;
        try {
            channel = (ChannelExec) session.openChannel("exec");
            channel.setCommand(command);
            InputStream answer = channel.getInputStream();
            OutputStream out = channel.getOutputStream();
            channel.connect(CONNECT_MS);
            if (input != null) {
                byte[] buffer = new byte[32 * 1024];
                long total = 0;
                for (int count; (count = input.read(buffer)) > 0; ) {
                    out.write(buffer, 0, count);
                    total += count;
                    if (sent != null) sent.accept((int) (total / 1024));
                }
            }
            out.close();
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int count; (count = answer.read(buffer)) > 0; ) if (text.size() < 64 * 1024) text.write(buffer, 0, count);
            for (int i = 0; i < 50 && !channel.isClosed(); i++) Thread.sleep(20);
            if (input != null && channel.getExitStatus() != 0) throw new Failure("copy", "", null);
            return new String(text.toByteArray(), StandardCharsets.UTF_8);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new Failure("cancelled", "", e);
        } catch (JSchException | IOException e) {
            if (e instanceof Failure) throw (Failure) e;
            throw new Failure("connection", "", e);
        } finally {
            if (channel != null) channel.disconnect();
        }
    }

    /** The service reports each step on a line of its own and goes on until the channel closes. */
    private void askInstall(String target) throws Failure {
        ChannelExec channel = null;
        Thread limit = null;
        boolean[] late = {false};
        try {
            channel = (ChannelExec) session.openChannel("exec");
            channel.setCommand("/usr/bin/luna-send-pub -i luna://com.webos.appInstallService/dev/install '"
                + new JSONObject().put("id", "com.ares.defaultName").put("ipkUrl", target).put("subscribe", true)
                    .toString().replace("\\/", "/") + "'");
            // Held open: an end of input stops the subscription.
            OutputStream input = channel.getOutputStream();
            BufferedReader lines = new BufferedReader(new InputStreamReader(channel.getInputStream(), StandardCharsets.UTF_8));
            channel.connect(CONNECT_MS);
            ChannelExec open = channel;
            limit = new Thread(() -> {
                try {
                    Thread.sleep(INSTALL_MS);
                    late[0] = true;
                    open.disconnect();
                } catch (InterruptedException e) {
                    // Answered in time.
                }
            });
            limit.setDaemon(true);
            limit.start();
            StringBuilder answer = new StringBuilder();
            for (String line; (line = lines.readLine()) != null; ) {
                answer.append(line);
                JSONObject json;
                try {
                    json = new JSONObject(answer.toString());
                } catch (JSONException e) {
                    continue; // Goes on in the next line.
                }
                answer.setLength(0);
                JSONObject details = json.optJSONObject("details");
                String state = details == null ? "" : details.optString("state");
                switch (TvInstallRules.installState(json.optBoolean("returnValue", true), state)) {
                    case TvInstallRules.INSTALLED:
                        input.close();
                        return;
                    case TvInstallRules.FAILED:
                        String why = details == null ? "" : details.optString("reason");
                        throw new Failure("install", why.isEmpty() ? json.optString("errorText", state) : why, null);
                    default:
                }
            }
            throw new Failure(late[0] ? "no-answer" : "connection", "", null);
        } catch (JSONException | JSchException | IOException e) {
            if (e instanceof Failure) throw (Failure) e;
            throw new Failure(late[0] ? "no-answer" : "connection", "", e);
        } finally {
            if (limit != null) limit.interrupt();
            if (channel != null) channel.disconnect();
        }
    }

    void launch(String app) throws Failure {
        run("/usr/bin/luna-send-pub -n 1 luna://com.webos.applicationManager/launch '{\"id\":\"" + app + "\"}'", null, null);
    }

    @Override
    public void close() {
        session.disconnect();
    }
}
