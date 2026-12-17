package pk.edu.imdad.model;

import java.util.regex.Pattern;

/**
 * Shared boundary validation helpers for identifiers, counters, and coordinate bounds.
 */
public final class ModelPreconditions {
    /** Pattern required for all simulation identifiers. */
    public static final Pattern ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    /** Minimum allowed simulation longitude. */
    public static final double MIN_LON = 72.8;
    /** Maximum allowed simulation longitude. */
    public static final double MAX_LON = 73.3;
    /** Minimum allowed simulation latitude. */
    public static final double MIN_LAT = 33.4;
    /** Maximum allowed simulation latitude. */
    public static final double MAX_LAT = 33.9;
    /** Maximum allowed affected person count. */
    public static final int MAX_AFFECTED = 1_000_000;
    /** Maximum allowed place text length in UTF-16 code units/chars per bridge spec. */
    public static final int MAX_PLACE_LENGTH = 256;

    private ModelPreconditions() {
    }

    /**
     * Validates an identifier against {@code ^[A-Za-z0-9_-]{1,64}$}.
     *
     * @param value identifier value
     * @param field field path for diagnostics
     * @return the validated identifier
     * @throws DomainException if null or not matching the identifier pattern
     */
    public static String requireId(String value, String field) {
        if (value == null || !ID_PATTERN.matcher(value).matches()) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    field + " must match [A-Za-z0-9_-]{1,64}",
                    field
            );
        }
        return value;
    }

    /**
     * Validates that a counter is nonnegative.
     *
     * @param value counter value
     * @param field field path
     * @return validated value
     * @throws DomainException if negative
     */
    public static long requireNonNegative(long value, String field) {
        if (value < 0) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    field + " must be nonnegative",
                    field
            );
        }
        return value;
    }

    /**
     * Validates that a revision or generation number is strictly positive.
     *
     * @param value value to check
     * @param field field path
     * @return validated value
     * @throws DomainException if {@code value <= 0}
     */
    public static long requirePositive(long value, String field) {
        if (value <= 0) {
            throw new DomainException(
                    ErrorCode.VALIDATION_ERROR,
                    field + " must be positive",
                    field
            );
        }
        return value;
    }

    /**
     * Increments a nonnegative {@code long} counter while failing explicitly on overflow.
     *
     * @param current current nonnegative value
     * @param field counter name
     * @return {@code current + 1}
     * @throws ArithmeticException if overflow occurs
     */
    public static long incrementExact(long current, String field) {
        if (current < 0) {
            throw new IllegalStateException("Negative counter for " + field);
        }
        return Math.addExact(current, 1L);
    }

    /**
     * Validates a 64-character lowercase SHA-256 hex digest.
     *
     * @param hash hex string
     * @param field field path
     * @return validated hash
     * @throws DomainException if invalid
     */
    public static String requireSha256Hex(String hash, String field) {
        if (hash == null || hash.length() != 64) {
            throw new DomainException(ErrorCode.VALIDATION_ERROR, field + " must be 64-char hex SHA-256", field);
        }
        for (int i = 0; i < hash.length(); i++) {
            char c = hash.charAt(i);
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
                throw new DomainException(ErrorCode.VALIDATION_ERROR, field + " must be lowercase hex SHA-256", field);
            }
        }
        return hash;
    }
}
