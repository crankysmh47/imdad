package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Reason for closing a simulated case.
 */
public enum CloseReason {
    COMPLETED("completed"),
    CANCELLED("cancelled");

    private final String wire;

    CloseReason(String wire) {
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
     * Parses an exact wire string into a {@link CloseReason}.
     * @param raw exact wire string
     * @return matching close reason
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static CloseReason fromWire(String raw) {
        for (CloseReason v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown close reason: " + raw);
    }
}
