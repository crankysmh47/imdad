package pk.edu.imdad.model;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * Triage action values produced by IDRL rules.
 */
public enum Action {
    SUGGEST_DISPATCH("suggest_dispatch"),
    CLARIFY("clarify"),
    REVIEW_REFERRAL("review_referral"),
    REVIEW_NON_EMERGENCY("review_non_emergency");

    private final String wire;

    Action(String wire) {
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
     * Parses an exact wire string into an {@link Action}.
     * @param raw exact wire string
     * @return matching action
     * @throws IllegalArgumentException if unknown
     */
    @JsonCreator
    public static Action fromWire(String raw) {
        for (Action v : values()) {
            if (v.wire.equals(raw)) {
                return v;
            }
        }
        throw new IllegalArgumentException("Unknown action: " + raw);
    }
}
