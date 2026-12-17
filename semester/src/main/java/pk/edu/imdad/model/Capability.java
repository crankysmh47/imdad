package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Simulated emergency unit capability types.
 */
public enum Capability {
    AMBULANCE("ambulance"),
    FIRE("fire"),
    RESCUE("rescue");

    private final String wire;

    Capability(String wire) {
        this.wire = wire;
    }

    /**
     * Returns the lowercase wire name.
     * @return lowercase wire name
     */
    @JsonValue
    public String wire() {
        return wire;
    }

    /**
     * Parses an exact wire string into a {@link Capability}.
     * @param raw exact wire string
     * @return matching capability
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static Capability fromWire(String raw) {
        for (Capability v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown capability: " + raw);
    }
}
