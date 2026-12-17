package pk.edu.imdad.idrl;

import java.util.List;
import java.util.Objects;

/**
 * Immutable root AST node containing ordered compiled rules sorted by descending priority then source index.
 *
 * @param rules immutable ordered list of 1..128 compiled rules
 * @param span source span
 */
public record PolicyNode(List<RuleNode> rules, SourceSpan span) implements IdrlNode {
    /**
     * Validates rule count bounds and copies rules immutably.
     */
    public PolicyNode {
        rules = rules == null ? List.of() : List.copyOf(rules);
        if (rules.isEmpty() || rules.size() > 128) {
            throw new IllegalArgumentException("Policy must contain 1..128 rules");
        }
        Objects.requireNonNull(span, "span");
    }
}
