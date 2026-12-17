package pk.edu.imdad.model;

/**
 * Immutable metadata describing one compiled IDRL rule for API and UI outlines.
 *
 * @param name rule identifier preserving original casing
 * @param priority rule priority in [0, 1000]
 * @param sourceIndex zero-based source declaration index
 */
public record PolicyRuleMeta(
        String name,
        int priority,
        int sourceIndex
) {
    /**
     * Validates rule metadata bounds.
     */
    public PolicyRuleMeta {
        if (name == null || name.isBlank() || name.length() > 64) {
            throw new IllegalArgumentException("Rule name must be 1..64 characters");
        }
        if (priority < 0 || priority > 1000) {
            throw new IllegalArgumentException("Rule priority must be in [0, 1000]");
        }
        if (sourceIndex < 0) {
            throw new IllegalArgumentException("sourceIndex must be nonnegative");
        }
    }
}
