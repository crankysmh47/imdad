package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Derived status of a simulated unit computed from serviceability and active binding.
 */
public enum UnitStatus {
    AVAILABLE("available"),
    HELD("held"),
    ASSIGNED("assigned"),
    UNAVAILABLE("unavailable");

    private final String wire;

    UnitStatus(String wire) {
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
     * Parses an exact wire string into a {@link UnitStatus}.
     * @param raw exact wire string
     * @return matching status
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static UnitStatus fromWire(String raw) {
        for (UnitStatus v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown unit status: " + raw);
    }
}
