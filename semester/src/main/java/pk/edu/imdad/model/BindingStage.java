package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Stage of an exclusive unit binding.
 */
public enum BindingStage {
    HELD("held"),
    ASSIGNED("assigned");

    private final String wire;

    BindingStage(String wire) {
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
     * Parses an exact wire string into a {@link BindingStage}.
     * @param raw exact wire string
     * @return matching stage
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static BindingStage fromWire(String raw) {
        for (BindingStage v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown binding stage: " + raw);
    }
}
