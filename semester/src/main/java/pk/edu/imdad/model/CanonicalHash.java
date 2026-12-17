package pk.edu.imdad.model;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Objects;

/**
 * Canonical SHA-256 hashing utilities for policies, payloads, and replay digests.
 */
public final class CanonicalHash {
    private CanonicalHash() {
    }

    /**
     * Computes lowercase SHA-256 hex digest of a UTF-8 string.
     *
     * @param utf8Text input text
     * @return 64-char lowercase hex digest
     */
    public static String sha256Hex(String utf8Text) {
        Objects.requireNonNull(utf8Text, "utf8Text");
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(utf8Text.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
                sb.append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    /**
     * Normalizes CRLF and CR line endings to LF.
     *
     * @param text raw text
     * @return LF-normalized text
     */
    public static String normalizeLf(String text) {
        Objects.requireNonNull(text, "text");
        return text.replace("\r\n", "\n").replace('\r', '\n');
    }

    /**
     * Normalizes CRLF and CR line endings to LF and computes SHA-256 hex digest.
     *
     * @param text raw text
     * @return 64-char lowercase hex digest of LF-normalized UTF-8 bytes
     */
    public static String sha256NormalizedLf(String text) {
        return sha256Hex(normalizeLf(text));
    }
}
