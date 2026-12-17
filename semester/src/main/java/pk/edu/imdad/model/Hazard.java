package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Hazard dimensions tracked on every case.
 */
public enum Hazard {
    INJURY("injury"),
    FIRE("fire"),
    TRAPPED("trapped");

    private final String wire;

    Hazard(String wire) {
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
     * Parses an exact wire key into a {@link Hazard}.
     * @param raw exact wire string
     * @return matching hazard constant
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static Hazard fromWire(String raw) {
        for (Hazard v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown hazard: " + raw);
    }
}
