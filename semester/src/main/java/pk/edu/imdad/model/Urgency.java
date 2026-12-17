package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Triage urgency levels ordered from highest to lowest dispatch priority.
 */
public enum Urgency {
    PROMPT_REVIEW("prompt_review", 3),
    STANDARD_REVIEW("standard_review", 2),
    UNKNOWN("unknown", 1);

    private final String wire;
    private final int rank;

    Urgency(String wire, int rank) {
        this.wire = wire;
        this.rank = rank;
    }

    /**
     * Returns the lowercase snake_case wire name.
     * @return lowercase wire name
     */
    @JsonValue
    public String wire() {
        return wire;
    }

    /**
     * Returns the numeric urgency rank (higher means more urgent).
     * @return urgency rank
     */
    public int rank() {
        return rank;
    }

    /**
     * Parses an exact wire string into an {@link Urgency}.
     * @param raw exact wire string
     * @return matching urgency
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static Urgency fromWire(String raw) {
        for (Urgency v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown urgency: " + raw);
    }
}
