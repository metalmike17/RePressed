package io.github.metalmike17.scratch;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Finds the paired computer again when its address has changed. The pairing code is never sent while looking:
 *  the computer has to prove that it knows the code by answering a random question. */
final class Finder {
    static final int PORT = 4748;
    private static final Pattern LINK = Pattern.compile("http://(\\d{1,3}(?:\\.\\d{1,3}){3}):" + PORT + "/#([A-Za-z0-9_-]{16})");

    /** Returns {address, code}, or null if this is not a RePressed code for a computer on a private network. */
    static String[] read(String text) {
        Matcher m = LINK.matcher(text == null ? "" : text.trim());
        try { return m.matches() && InetAddress.getByName(m.group(1)).isSiteLocalAddress() ? new String[] {m.group(1), m.group(2)} : null; }
        catch (UnknownHostException e) { return null; }
    }

    static boolean isOurs(String host, String code, int timeout) {
        byte[] r = new byte[18]; new SecureRandom().nextBytes(r);
        String ask = Base64.getUrlEncoder().withoutPadding().encodeToString(r);
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(host, PORT), timeout); s.setSoTimeout(1500);
            s.getOutputStream().write(("GET /hello?n=" + ask + " HTTP/1.1\r\nHost: " + host + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            ByteArrayOutputStream got = new ByteArrayOutputStream(); byte[] b = new byte[1024]; InputStream in = s.getInputStream();
            for (int n; got.size() < 4096 && (n = in.read(b)) > 0; ) got.write(b, 0, n);
            Mac mac = Mac.getInstance("HmacSHA256"); mac.init(new SecretKeySpec(code.getBytes(StandardCharsets.US_ASCII), "HmacSHA256"));
            String want = Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(("repressed:" + ask).getBytes(StandardCharsets.US_ASCII)));
            String reply = got.toString("US-ASCII"); int at = reply.indexOf("\r\n\r\n");
            return reply.startsWith("HTTP/1.1 200") && at > 0 && MessageDigest.isEqual(want.getBytes(StandardCharsets.US_ASCII), reply.substring(at + 4).trim().getBytes(StandardCharsets.US_ASCII));
        } catch (Exception e) { return false; }
    }

    /** Tries every neighbour on the phone's own private networks: Wi-Fi, and a computer on the USB cable. */
    static String search(String code) {
        Set<String> all = new LinkedHashSet<>();
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback() || n.getName().matches("(tun|ppp|rmnet|ccmni|wg).*")) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses())) if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                    String me = a.getHostAddress(), net = me.substring(0, me.lastIndexOf('.') + 1);
                    for (int i = 1; i < 255; i++) if (!me.equals(net + i)) all.add(net + i);
                }
            }
        } catch (SocketException e) { return null; }
        AtomicReference<String> found = new AtomicReference<>(); ExecutorService pool = Executors.newFixedThreadPool(48);
        for (String h : all) pool.execute(() -> { if (found.get() == null && isOurs(h, code, 400)) found.set(h); });
        pool.shutdown();
        try { while (found.get() == null && !pool.awaitTermination(50, TimeUnit.MILLISECONDS)) { /* still looking */ } } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        pool.shutdownNow(); return found.get();
    }
}
