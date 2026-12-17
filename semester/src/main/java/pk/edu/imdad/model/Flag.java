package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Explicit normalized flags emitted by the facts bridge.
 */
public enum Flag {
    EXPLICIT_REFERRAL("explicit_referral"),
    EXPLICIT_NON_EMERGENCY("explicit_non_emergency"),
    FIRE_TAG_SUPPRESSED("fire_tag_suppressed");

    private final String wire;

    Flag(String wire) {
        this.wire = wire;
    }

    /**
     * Returns the lowercase snake_case wire representation.
     * @return lowercase wire name
     */
    @JsonValue
    public String wire() {
        return wire;
    }

    /**
     * Parses an exact wire string into a {@link Flag}.
     * @param raw exact wire string
     * @return matching flag constant
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static Flag fromWire(String raw) {
        for (Flag v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown flag: " + raw);
    }
}
