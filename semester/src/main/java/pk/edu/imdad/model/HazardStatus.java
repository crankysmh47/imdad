package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Three-valued hazard state in Imdad facts.
 */
public enum HazardStatus {
    REPORTED("reported"),
    DENIED("denied"),
    UNKNOWN("unknown");

    private final String wire;

    HazardStatus(String wire) {
        this.wire = wire;
    }

    /**
     * Returns the lowercase wire representation.
     * @return lowercase wire name
     */
    @JsonValue
    public String wire() {
        return wire;
    }

    /**
     * Parses an exact wire string into a {@link HazardStatus}.
     * @param raw exact wire string
     * @return matching status constant
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static HazardStatus fromWire(String raw) {
        for (HazardStatus v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown hazard status: " + raw);
    }
}
