package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Supported command event types on the simulation boundary.
 */
public enum EventType {
    FACTS("facts"),
    PIN("pin"),
    AVAILABILITY("availability"),
    TICK("tick"),
    APPROVE("approve"),
    CLOSE("close"),
    RETRY("retry");

    private final String wire;

    EventType(String wire) {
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
     * Parses an exact wire string into an {@link EventType}.
     * @param raw exact wire string
     * @return matching event type
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static EventType fromWire(String raw) {
        for (EventType v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown event type: " + raw);
    }
}
