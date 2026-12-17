package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Case lifecycle phases in strict precedence order.
 */
public enum CasePhase {
    CLOSED("closed"),
    MANUAL_REVIEW("manual_review"),
    PAUSED("paused"),
    REVIEW("review"),
    NEEDS_PIN("needs_pin"),
    WAITING("waiting"),
    PARTIAL("partial"),
    HELD("held"),
    ASSIGNED("assigned");

    private final String wire;

    CasePhase(String wire) {
        this.wire = wire;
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
     * Parses an exact wire string into a {@link CasePhase}.
     * @param raw exact wire string
     * @return matching phase
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static CasePhase fromWire(String raw) {
        for (CasePhase v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown case phase: " + raw);
    }
}
