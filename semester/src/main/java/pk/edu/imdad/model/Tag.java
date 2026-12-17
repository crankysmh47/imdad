package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Incident classification tags supported by IDRL and the Imdad extractor.
 */
public enum Tag {
    CRASH("crash"),
    MEDICAL("medical"),
    FIRE("fire"),
    OTHER("other");

    private final String wire;

    Tag(String wire) {
        this.wire = wire;
    }

    /**
     * Returns the lowercase wire representation of this tag.
     * @return lowercase wire name
     */
    @JsonValue
    public String wire() {
        return wire;
    }

    /**
     * Parses a wire string into a {@link Tag} without coercion or case-folding.
     * @param raw exact wire string
     * @return matching tag enum constant
     * @throws IllegalArgumentException if {@code raw} is null or unknown
     */
    @JsonCreator
    public static Tag fromWire(String raw) {
        for (Tag v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown tag: " + raw);
    }
}
