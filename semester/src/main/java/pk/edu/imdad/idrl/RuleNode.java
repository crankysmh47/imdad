package pk.edu.imdad.idrl;

import java.util.List;
import java.util.Objects;

/**
 * Immutable AST node representing a single compiled IDRL rule.
 *
 * @param name rule identifier preserving original casing
 * @param priority rule priority in [0, 1000]
 * @param sourceIndex zero-based source declaration order
 * @param condition boolean condition AST
 * @param effects nonempty ordered list of rule effects
 * @param span source span
 */
public record RuleNode(
        String name,
        int priority,
        int sourceIndex,
        Expr condition,
        List<Effect> effects,
        SourceSpan span
) implements IdrlNode {
    /**
     * Validates rule invariants and copies effects immutably.
     */
    public RuleNode {
        if (name == null || name.isBlank() || name.length() > 64) {
            throw new IllegalArgumentException("Rule name must be 1..64 characters");
        }
        if (priority < 0 || priority > 1000) {
            throw new IllegalArgumentException("Rule priority must be in [0, 1000]");
        }
        if (sourceIndex < 0) {
            throw new IllegalArgumentException("sourceIndex must be nonnegative");
        }
        Objects.requireNonNull(condition, "condition");
        effects = effects == null ? List.of() : List.copyOf(effects);
        if (effects.isEmpty() || effects.size() > 16) {
            throw new IllegalArgumentException("Rule must have 1..16 effects");
        }
        Objects.requireNonNull(span, "span");
    }
}
